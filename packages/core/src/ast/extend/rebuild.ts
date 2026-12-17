/**
 * REBUILD — writes nested output again with the blocks the deferred fold moves, splits or
 * drops ({@link restructureNestedSlots}, ledger X22).
 *
 * The walk wrote every rule where it stands. A rule the re-solved plan raises is written
 * at that same place, but outside the blocks it rises out of: those are closed before it
 * and opened again after it ({@link Cut}), so nothing moves across another block (ledger
 * C10). A block is opened when something is first written in it, so one left with
 * nothing on one side of a raised rule is not written there. Nothing is evaluated: the
 * bytes are the ones the walk wrote.
 */

/**
 * The extent of one part of a block the walk wrote: its first chunk, its body's, the
 * chunk after its close (-1 while open), its indent, what it holds
 * ({@link DynExtendSlot.leaves}), and how many closed rules it stands directly inside
 * that are not among the blocks around it.
 */
export interface BlockExtent {
  rule: boolean;
  mark: number;
  body: number;
  end: number;
  idt: string;
  leaves: number[] | null | undefined;
  above: number;
}

/** How the nested writer writes a block's open and close, so the fold writes what it would. */
export interface NestedWriter {
  /** One indent level, and a block's `{`. */
  indent: string;
  open: string;

  /** A block's `}`, after its indent. */
  close: string;

  /** A rule's selector header at indent `idt`. */
  selectors(own: string[], idt: string): string;
}

/** The output the fold restructures: the writer's chunks, the positions and pseudo-element split blocks recorded against them. */
export interface NestedOutput<Split extends { header: number; end: number }> {
  chunks: string[];
  positions: Array<{ start: number; end: number }> | null;
  splitBlocks: Split[] | null;
}

/** A copy of the walk's chunks `[from, to)`, `levels` indent levels out. */
interface Run { from: number; to: number; levels: number }

/** What the fold composes: text, a copy of what the walk wrote, or the close of a block at a depth. */
export type Piece = string | Run | { close: number };

/**
 * A block the fold writes for the rule block whose first chunk is `own`, outside the open
 * rule block at `from` and the ones in it, inside the at-rules between `from` and `own`;
 * the pieces hold the at-rules in the rule itself. They are for the depth it lands at,
 * `depth` where none of those blocks is open.
 */
export interface Cut { from: number; own: number; depth: number; write(depth: number): Piece[] }

/** A block `[mark, to)` written outside the block at `from`; `order` is the last edit made in it ({@link Edits.gone}). */
interface Raised { from: number; depth: number; to: number; order: number }

/**
 * The edits of one fold. `gone` numbers each dropped chunk by the edit that dropped it, so
 * a raised block is written without what an earlier edit dropped in it, whatever is
 * dropped around it later. `before` and `after` hold what is written next to a chunk,
 * `header` the new header of a raised block, `blocks` the blocks by first chunk that may
 * be cut or left empty, and `semis` the last chunks of the declarations in them.
 */
export interface Edits {
  order: number;
  gone: Int32Array;
  before: Map<number, Cut[]>;
  after: Map<number, Cut[]>;
  header: Map<number, string>;
  raised: Map<number, Raised>;
  blocks: Map<number, BlockExtent>;
  semis: Set<number>;

  /** The first chunks of the rules something in them is written outside of. */
  cut: Set<number>;

  /** The records `semis` was read from: the parts of a rule share one. */
  read: Set<readonly number[]>;

  /** The header chunks of the nested rules, whose lines a raised block re-indents with its indent chunks. */
  headers: ReadonlySet<number>;
}

export const newEdits = (chunks: number, headers: ReadonlySet<number>): Edits => ({
  order: 0,
  gone: new Int32Array(chunks),
  before: new Map(),
  after: new Map(),
  header: new Map(),
  raised: new Map(),
  blocks: new Map(),
  semis: new Set(),
  cut: new Set(),
  read: new Set(),
  headers
});

/** Drop the chunks `[from, to)`. */
export function drop(edits: Edits, from: number, to: number): void {
  edits.order++;
  for (let i = from; i < to; i++) {
    edits.gone[i] ||= edits.order;
  }
}

export function insertAt(at: Map<number, Cut[]>, chunk: number, cut: Cut): void {
  const list = at.get(chunk);
  if (list === undefined) {
    at.set(chunk, [cut]);
  } else {
    list.push(cut);
  }
}

/** The chunk is blank: an indent, or nothing. */
function isBlank(chunk: string): boolean {
  for (let i = 0; i < chunk.length; i++) {
    const code = chunk.charCodeAt(i);
    if (code !== 0x20 && code !== 0x0A) {
      return false;
    }
  }
  return true;
}

/** The chunk a block's close starts at: its indent, or its `}`. */
const exitOf = (block: BlockExtent): number => block.end - (block.idt === '' ? 1 : 2);

/** A block the rebuild is inside of, written at `depth`. `copy` — its header was written already; `start` — the first chunk of the part that is open. */
interface Entry { block: BlockExtent; depth: number; copy: boolean; start: number; exit: number }

/** The new chunks while they are written. */
class Rebuild {
  readonly chunks: string[] = [];

  /** Old chunk to new. */
  readonly map: Int32Array;
  readonly copied: Array<[from: number, to: number, at: number]> = [];

  /** The written parts of each block, by its old header chunk. */
  readonly parts = new Map<number, Array<[header: number, end: number]>>();

  /** The blocks around what is written next, outermost first; the first `opened` of them are open. */
  private readonly stack: Entry[] = [];
  private opened = 0;

  /** Blank chunks waiting for what they indent: an old chunk and its levels each. */
  private readonly held: number[] = [];
  private readonly strips: RegExp[] = [];
  private newline = true;

  /** The chunk of the `;` a close would drop, -1 when something follows it. */
  private semi = -1;

  /** 1 for each chunk an edit is recorded at or a block that may be cut ends at: the others, nearly all, are only copied. */
  private readonly edited: Uint8Array;

  private readonly old: readonly string[];
  private readonly edits: Edits;
  private readonly writer: NestedWriter;

  constructor(old: readonly string[], edits: Edits, writer: NestedWriter) {
    this.old = old;
    this.edits = edits;
    this.writer = writer;
    this.map = new Int32Array(old.length + 1);
    this.edited = new Uint8Array(old.length + 1);
    for (const at of [edits.raised, edits.before, edits.after, edits.header, edits.blocks]) {
      for (const i of at.keys()) {
        this.edited[i] = 1;
      }
    }
    for (const block of edits.blocks.values()) {
      this.edited[exitOf(block)] = 1;
    }
  }

  /** The depth `block` was written at. */
  private depthOf(block: BlockExtent): number {
    return this.writer.indent === '' ? 0 : block.idt.length / this.writer.indent.length;
  }

  private push(text: string): void {
    this.chunks.push(text);
    if (text !== '') {
      this.newline = text.endsWith('\n');
      this.semi = -1;
    }
  }

  /** Write old chunk `i`, `levels` levels out. */
  private pushOld(i: number, levels: number): void {
    let text = (this.edited[i] === 1 ? this.edits.header.get(i) : undefined) ?? this.old[i]!;
    if (levels > 0 && (this.edits.headers.has(i) || (this.newline && text !== '' && isBlank(text)))) {
      text = text.replace(this.strips[levels] ??= new RegExp(`(^|\\n) {${levels * 2}}`, 'g'), '$1');
    }
    this.map[i] = this.chunks.length;
    this.push(text);
    if (text === ';' && this.edits.semis.has(i)) {
      this.semi = this.chunks.length - 1;
    }
  }

  /** Open the blocks around what is written next, and write the blanks that waited for it. */
  private open(): void {
    while (this.opened < this.stack.length) {
      const entry = this.stack[this.opened++]!;
      const { mark, body } = entry.block;
      const levels = this.depthOf(entry.block) - entry.depth;
      entry.start = this.chunks.length;
      for (let i = mark; i < body; i++) {
        const first = this.map[i]!;
        this.pushOld(i, levels);
        if (entry.copy) {
          this.map[i] = first;
        }
      }
      if (entry.copy) {
        this.copied.push([mark, body, entry.start]);
      }
      entry.copy = true;
    }
    const { held } = this;
    for (let k = 0; k < held.length; k += 2) {
      this.pushOld(held[k]!, held[k + 1]!);
    }
    held.length = 0;
  }

  /** Write a block's close at `depth`, without the `;` before it under compress. */
  private close(depth: number): void {
    if (this.semi >= 0) {
      this.chunks[this.semi] = '';
    }
    if (depth > 0 && this.writer.indent !== '') {
      this.push(this.writer.indent.repeat(depth));
    }
    this.push(this.writer.close);
  }

  /** Close the open blocks past the first `count`. */
  private closeTo(count: number): void {
    this.held.length = 0;
    while (this.opened > count) {
      const { block, depth, start } = this.stack[--this.opened]!;
      this.close(depth);
      const header = block.mark + (block.idt === '' ? 0 : 1);
      const part: [number, number] = [start + header - block.mark, this.chunks.length];
      const parts = this.parts.get(header);
      if (parts === undefined) {
        this.parts.set(header, [part]);
      } else {
        parts.push(part);
      }
    }
  }

  /**
   * Write a block, met in a run `levels` levels out, outside the open rule block at `from`
   * and the ones in it, inside the at-rules of those that start before `own`: they close
   * here and open again for what follows it.
   */
  private outside(from: number, own: number, outer: number, levels: number, write: (depth: number) => void): void {
    const { stack } = this;
    let count = 0;
    while (count < stack.length && !(stack[count]!.block.rule && stack[count]!.block.mark >= from)) {
      count++;
    }
    let depth = count < stack.length ? stack[count]!.depth : outer - levels;
    this.closeTo(count);
    const inside = stack.splice(count);
    for (const { block } of inside) {
      if (!block.rule && block.mark < own) {
        stack.push({ block, depth: depth++, copy: true, start: -1, exit: -1 });
      }
    }
    write(depth);
    this.closeTo(count);
    stack.length = count;
    stack.push(...inside);
  }

  private place(cuts: readonly Cut[] | undefined, levels: number): void {
    for (const cut of cuts ?? []) {
      this.outside(cut.from, cut.own, cut.depth, levels, depth => this.compose(cut.write(depth)));
    }
  }

  private compose(pieces: readonly Piece[]): void {
    this.open();
    for (const piece of pieces) {
      if (typeof piece === 'string') {
        this.push(piece);
        if (piece === ';') {
          this.semi = this.chunks.length - 1;
        }
      } else if ('close' in piece) {
        this.close(piece.close);
      } else {
        this.copied.push([piece.from, piece.to, this.chunks.length]);
        for (let i = piece.from; i < piece.to; i++) {
          const at = this.map[i]!;
          this.pushOld(i, piece.levels);
          this.map[i] = at;
        }
      }
    }
  }

  /** Enter a block that may be cut or left empty: its header waits for something to be written in it. */
  private enter(block: BlockExtent, levels: number): void {
    this.stack.push({
      block,
      depth: this.depthOf(block) - levels,
      copy: false,
      start: -1,
      exit: exitOf(block)
    });
    this.map.fill(this.chunks.length, block.mark, block.body);
  }

  /**
   * Write the old chunks `[from, to)`, `levels` levels out, with the edits recorded at
   * them, but for what was dropped by edit `order` or before; `self` is the raised block being written.
   */
  run(from: number, to: number, levels: number, order: number, self: number): void {
    const { edits, stack } = this;
    for (let i = from; i < to; i++) {
      if (this.edited[i] === 0) {
        this.writeOld(i, levels, order);
        continue;
      }
      const raised = i === self ? undefined : edits.raised.get(i);
      if (raised !== undefined) {
        this.outside(raised.from, i, raised.depth, levels, depth => this.run(i, raised.to, raised.depth - depth, raised.order, i));
        i = raised.to - 1;
        continue;
      }
      this.place(edits.before.get(i), levels);
      const block = edits.blocks.get(i);
      const top = stack[stack.length - 1];
      if (block !== undefined) {
        this.enter(block, levels);
        i = block.body - 1;
      } else if (top?.exit === i) {
        const last = top.block.end - 1;
        this.map.fill(this.chunks.length, i, last + 1);
        this.closeTo(stack.length - 1);
        stack.pop();
        i = last;
      } else {
        this.writeOld(i, levels, order);
      }
      this.place(edits.after.get(i), levels);
    }
  }

  /** Write old chunk `i`, unless edit `order` or one before it dropped it. */
  private writeOld(i: number, levels: number, order: number): void {
    this.map[i] = this.chunks.length;
    const gone = this.edits.gone[i]!;
    if (gone !== 0 && gone <= order) {
      return;
    }
    if (this.opened < this.stack.length) {
      if (isBlank(this.old[i]!)) {
        this.held.push(i, levels);
        return;
      }
      this.open();
    }
    this.pushOld(i, levels);
  }
}

/**
 * Write the chunks of `out` again with `edits`. The positions and pseudo-element split
 * blocks recorded against the old chunks are carried over: what is written twice (a
 * copied declaration, the header of a block opened again) maps each time.
 */
export function rebuild<Split extends { header: number; end: number }>(out: NestedOutput<Split>, edits: Edits, writer: NestedWriter): void {
  const to = new Rebuild(out.chunks, edits, writer);
  to.run(0, out.chunks.length, 0, Infinity, -1);
  to.map[out.chunks.length] = to.chunks.length;
  if (out.positions !== null) {
    carryPositions(out.positions, to);
  }
  out.splitBlocks = out.splitBlocks?.flatMap((block) => {
    const tracked = edits.blocks.has(block.header) || edits.blocks.has(block.header - 1);
    return tracked
      ? (to.parts.get(block.header) ?? []).map(([header, end]) => ({ ...block, header, end }))
      : { ...block, header: to.map[block.header]!, end: to.map[block.end - 1]! + 1 };
  }) ?? null;
  out.chunks = to.chunks;
}

/**
 * Carry positions over to the rebuilt chunks. A position inside a copied run is copied
 * with it: the runs are kept by first chunk, sorted, and each position looks its run up
 * by binary search.
 */
function carryPositions(positions: Array<{ start: number; end: number }>, { copied, map }: Rebuild): void {
  const runs = copied.sort((a, b) => a[0] - b[0]);
  const count = positions.length;
  for (let index = 0; index < count; index++) {
    const p = positions[index]!;
    let lo = 0;
    let hi = runs.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (runs[mid]![0] <= p.start) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    for (let k = lo - 1; k >= 0 && runs[k]![0] === runs[lo - 1]![0]; k--) {
      const [from, to, at] = runs[k]!;
      if (p.end <= to && p.end > p.start) {
        positions.push({ ...p, start: at + p.start - from, end: at + p.end - from });
      }
    }
    const end = p.end <= p.start ? map[p.start]! : map[p.end - 1]! + 1;
    p.start = map[p.start]!;
    p.end = end;
  }
}
