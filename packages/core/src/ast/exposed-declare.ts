import { isThenable, mapMaybe, serialForEach, tryStep, type MaybePromise } from '@jesscss/awaitable-pipe';
import type { Context } from '../context.js';
import { ERR, WARN } from '../error/diagnostics.js';
import { callSiteLocation } from './call-site-location.js';
import { HEX } from './color.js';
import { isColorCall } from './color-call.js';
import { isValueSlotArray } from './css-grammar-helpers.js';
import { hashKey } from '../hash-key.js';
import { exclude, release, type Exclusion } from './exclusion.js';
import { OUTSIDE_VALUE, PARTS, recordForm, recordValue, rejectRead, structural, type ExposedLane, type ExposedState } from './exposed.js';
import type { ExportColor, ExportRecipe } from './exposed-page.js';
import { isValueBlock, type CallValue, type Statement, type VariableDeclaration, type VariableExpose } from './nodes.js';
import { scopedWrite } from './path-heads.js';
import type { BindingCell, Frame } from './serialize.js';
import { emitValue, isValueGroupArray, type ValueGroup } from './value-eval.js';
import { makeColorRgb, makeList } from './value-factory.js';

/**
 * Ledger A4, A20, A22: which variables a stylesheet exposes. An `@expose` names
 * them; each assignment of one, made in the frame its `@expose` binds in, is
 * recorded, so a read that reaches any of them is a read of the variable
 * ({@link exposedName}), as every read of an exported JavaScript `let` is. The
 * evaluator writes its live cells and scoped reassignments through
 * {@link writeCell} and {@link writeReassign}.
 */

/** What the runtime module is generated from ({@link ExposedDeclarations.runtime}). */
export interface ExportRuntime {
  /** Every name exported. */
  readonly exports: Set<string>;

  /** The compile-time CSS of each export a derived value reads, but one built from others. */
  readonly defaults: Map<string, string>;

  /** The unit of each export a CSS form reads, `%` for each percentage export: the only one the runtime takes for it (`exposed-units.ts`). */
  readonly units: Map<string, string>;

  /** The unit of each export declared with one, which the runtime gives a bare `0` (`exposed-units.ts` `noteForm`). */
  readonly zeros: Map<string, string>;

  /** Each export whose custom property holds its ratio, `50%` as `0.5`: one declared as a percentage (`exposed-units.ts` `noteForm`). */
  readonly ratios: Set<string>;

  /**
   * Each export held as written, never as a ratio: one a compile read both as
   * a ratio and as written, so it is compiled again with it here
   * ({@link mixedReads}).
   */
  readonly asWritten: ReadonlySet<string>;

  /** Each export that held a value that is not a percentage. */
  readonly written: Set<string>;

  /** How the page computes each exposed variable that a recipe reads and that is built from others, by its name. */
  readonly own: Map<string, ExportRecipe | ExportColor>;

  /** Each generated custom property, by its name, with how the runtime computes it. */
  readonly derived: Map<string, ExportRecipe>;

  /** Each colour export: one whose value holds a colour and that reaches a parameter checked as a colour, directly or through another function. A colour name given for one at runtime takes the hex check (R8 §colour names). */
  readonly colors: Set<string>;

  /** Whether a recipe's own argument spells a colour name (`mix(@brand, red)`), which the runtime then reads. */
  literalNames: boolean;

  /** Whether a colour export's own value spells a colour name (`@brand: red`), so the runtime takes names for it. */
  ownNames: boolean;

  /** Whether a recipe passes an export to a parameter not checked as a colour (`extract(@list, 1)`). */
  indirect: boolean;

  /** Each generated custom property's name, by its recipe as JSON: one name per recipe, however the call is spelled. */
  readonly named: Map<string, string>;

  /** The generated custom properties' names. */
  readonly taken: Set<string>;

  /** By export of no known unit, the function whose slot fixed the unit it takes (`exposed-units.ts`). */
  readonly slots: Map<string, string>;
}

/**
 * What the runtime module is generated from, as data (`SerializeResult.runtime`):
 * every exposed name, its JavaScript key, the compile-time CSS of each one a
 * derived value reads, and each generated custom property with how it is
 * computed.
 */
export interface ExportRuntimeData {
  /** The stylesheet's key ({@link sheetKey}). */
  readonly sheet: string;
  readonly exports: readonly string[];

  /** Each exposed name by its JavaScript key ({@link exportKey}), the one the clash check uses. */
  readonly keys: Readonly<Record<string, string>>;
  readonly defaults: Readonly<Record<string, string>>;
  readonly units: Readonly<Record<string, string>>;

  /** The unit the runtime gives a bare `0` for each other export declared with one. */
  readonly zeros: Readonly<Record<string, string>>;
  readonly ratios: readonly string[];
  readonly derived: Readonly<Record<string, ExportRecipe>>;

  /** How each exposed variable a recipe reads that is built from others is computed from them, which it is while it is not set itself. */
  readonly own: Readonly<Record<string, ExportRecipe | ExportColor>>;

  /** Each export a recipe passes to a parameter checked as a colour. */
  readonly colors: readonly string[];

  /** Whether the runtime reads colour names even when the page does not opt in ({@link readsNames}). */
  readonly names: boolean;

  /** Whether a colour export's own value spells a colour name, so a name given for a colour export is read rather than refused. */
  readonly ownNames: boolean;

  /** Whether every export a recipe reads goes straight to a parameter checked as a colour (`lightness(@brand)`), so the runtime reads each as one colour. */
  readonly direct: boolean;
}

/**
 * Whether the runtime has to read colour names (R8-13). It does when the
 * stylesheet itself writes one it reads: a colour export's own value or a
 * recipe's own argument. A colour export a recipe passes through another function
 * (`luma(extract(@list, 1))`) takes the hex check like any other (owner,
 * 2026-11-13: *"I agree with the reco"*).
 */
const readsNames = (runtime: ExportRuntime): boolean => runtime.literalNames || runtime.ownNames;

/** The stylesheet's key: what its generated properties are named with, and its module on the page is known by. */
export const sheetKey = (context: Context | undefined): string => context?.id ?? hashKey('', 5);

/** A render's `runtime` result field: none when nothing is exported. */
export function runtimeData({ exports: x, context }: { readonly exports: ExposedDeclarations<unknown>; readonly context: Context | undefined }): { runtime?: ExportRuntimeData } {
  const runtime = x.runtime;
  return runtime === undefined
    ? {}
    : { runtime: { sheet: sheetKey(context), exports: [...runtime.exports], keys: Object.fromEntries(Array.from(x.keys, ([key, { name }]) => [key, name])), defaults: Object.fromEntries(runtime.defaults), units: Object.fromEntries(runtime.units), zeros: Object.fromEntries([...runtime.zeros].filter(([name, unit]) => unit !== '' && !runtime.units.has(name))), ratios: [...runtime.ratios], derived: Object.fromEntries(runtime.derived), own: Object.fromEntries(runtime.own), colors: [...runtime.colors], names: readsNames(runtime), ownNames: runtime.ownNames, direct: !runtime.indirect } };
}

/** The exposed variables a render declares ({@link exposedState}). */
export interface ExposedDeclarations<F> {
  /** The exports this compile holds as written ({@link mixedReads}). */
  readonly asWritten: ReadonlySet<string>;

  /** Undefined until a stylesheet exports a name: a read pays one check. */
  runtime: ExportRuntime | undefined;

  /** By name, the binding each export resolved to, and where the `@expose` that named it first is. */
  readonly bound: Map<string, { readonly value: CallValue; readonly frame: F; readonly site: () => string; readonly keyword: string }>;

  /** By JS key ({@link exportKey}), the name that has it and where it is exported. */
  readonly keys: Map<string, { readonly name: string; readonly site: () => string; readonly keyword: string }>;

  /** Each `@expose` activated, in the frame it binds in. */
  readonly declared: Array<{ readonly node: VariableExpose; readonly frame: F }>;

  /** The `@expose`s not yet resolved ({@link settle}), and the names they list. */
  pending: Array<PendingExpose<F>>;
  readonly pendingNames: Set<string>;

  /** By name, the top-level statements of the first file to declare and expose it, and where. */
  readonly owners: Map<string, { readonly own: readonly Statement[]; readonly site: () => string; readonly keyword: string }>;

  /** By name, the frame an `@expose` of it binds in and the first such `@expose`: where an assignment of the name is one of the exposed variable ({@link exposedWrite}). */
  readonly homes: Map<string, { readonly frame: F; readonly node: VariableExpose }>;

  /** By value node, the exposed variable each assignment of one is of, with the frame a read of it evaluates in ({@link exposedName}). */
  readonly bindings: Map<object, ExposedWrite<F>>;

  /** By name, an exposed variable's first assignment, then `null` once it has a second one, in any file, so its runtime default is its last value. */
  readonly assigned: Map<string, VariableDeclaration | null>;

  /** By name, the assignments of an exposed variable, each in a file of its own, then `null` once a second one in one file has warned. */
  readonly assignedIn: Map<string, VariableDeclaration[] | null>;

  /** By name, an exposed variable's latest assignment: its final value once the render ends ({@link exportFinals}). */
  readonly last: Map<string, ExposedWrite<F>>;

  /** By name, how many reads of an exposed variable are evaluating its value ({@link excluding}): a read of it there reads the value it reaches. */
  readonly within: Map<string, number>;
}

/** An `@expose` waiting for its frame to be complete, with how its names resolve there. */
interface PendingExpose<F> {
  readonly node: VariableExpose;
  readonly resolve: (name: string) => { value: CallValue; frame: F } | undefined;

  /** Where one of its names is, asked only for an error: the first location asked of a compile indexes each document. */
  readonly at: (exported: VariableExpose['names'][number]) => ReturnType<typeof callSiteLocation>;

  /** The top-level statements of the `@expose`'s file, where the activation knows them. */
  readonly own: readonly Statement[] | undefined;

  /** The names that file declares at its top level. */
  readonly declares: ReadonlySet<string>;
}

/** Where an `@expose` binds: how a name resolves there, and its file's top level when the caller knows it. */
export interface ExposeScope<F> {
  readonly resolve: PendingExpose<F>['resolve'];
  readonly own: readonly Statement[] | undefined;
}

/**
 * The key an exposed name has in the JS runtime: its dash-case turned to
 * camelCase, letter case otherwise kept (`brand-color` is `brandColor`,
 * `Brand-color` is `BrandColor`; a leading or trailing dash is dropped).
 */
export function exportKey(name: string): string {
  return name.replace(/-+(.?)/g, (_dashes, next: string, at: number) => (at === 0 ? next : next.toUpperCase()));
}

/** `file:line:column` of a location, for a diagnostic naming another site. */
function siteOf(at: ReturnType<typeof callSiteLocation>): string {
  return `${at.ctx.file?.name ?? ''}:${at.line ?? 1}:${at.column ?? 1}`;
}

const NONE: ReadonlySet<string> = new Set();

/** A render's exposed variables, none until an `@expose` activates ({@link declareExpose}). */
export function exposedState<F>(asWritten: ReadonlySet<string> = NONE): ExposedState<F> {
  return { asWritten, made: new Map(), given: new Map(), unitOwners: new Map(), forms: new Set(), descriptorsOf: undefined, runtime: undefined, bound: new Map(), keys: new Map(), declared: [], pending: [], pendingNames: new Set(), owners: new Map(), homes: new Map(), bindings: new Map(), assigned: new Map(), assignedIn: new Map(), last: new Map(), within: new Map() };
}

/**
 * The exports a compile read both as a ratio and as written (`$r: 10%;` read,
 * then `$r := 5px;` read, the second assignment in this file, an import or a
 * mixin): one custom property holds one form, so the stylesheet is compiled
 * again holding them as written. Until Jess has types no read may assume one
 * (owner 2026-11-19, ledger A22). Undefined when there are none.
 */
export function mixedReads(x: Pick<ExposedDeclarations<unknown>, 'runtime'>): ReadonlySet<string> | undefined {
  const runtime = x.runtime;
  if (runtime === undefined || runtime.ratios.size === 0 || runtime.written.size === 0) {
    return undefined;
  }
  const mixed = new Set([...runtime.ratios].filter(name => runtime.written.has(name)));
  return mixed.size === 0 ? undefined : mixed;
}

/** Each `@expose` among a document's top-level statements. */
export function forEachExpose(statements: readonly Statement[], declare: (node: VariableExpose) => void): void {
  for (const statement of statements) {
    if (statement.type === 'VariableExpose') {
      declare(statement);
    }
  }
}

/**
 * Ledger A20: an `@expose` at the top level of a stylesheet, whether rendered,
 * `@import`ed at the top level or `@compose`d, publishes each name it lists as
 * the binding a read in `frame` resolves to (`resolve`): one declared there, by
 * an imported file or by a mixin called there. One in a body (`nested`), or in
 * a file imported into one, is an error; one in a `(reference)` import does
 * nothing, as that file's rules are not written. The names resolve once the frame is
 * complete, at the first read of one of them ({@link settle}), so a read
 * written before the `@expose` is an export read too; the render activates the
 * root's before it starts, and the import planner a top-level sheet's.
 */
export function declareExpose<F>(node: VariableExpose, nested: boolean, frame: F, { resolve, own }: ExposeScope<F>, e: ExposedLane<F>): void {
  rejectNestedExpose(node, nested, e);
  const x = e.s.exports;
  if ((e.referenceImportDepth ?? 0) !== 0 || x.declared.some(declared => declared.node === node && declared.frame === frame)) {
    return;
  }
  x.declared.push({ node, frame });
  const declares = new Set<string>();
  for (const statement of own ?? []) {
    if (statement.type === 'VariableDeclaration') {
      declares.add(statement.name);
    }
  }
  x.pending.push({ node, resolve, own, declares, at: exported => callSiteLocation(exported, e.s) });
  for (const exported of node.names) {
    x.pendingNames.add(exported.name);
    if (!x.homes.has(exported.name)) {
      x.homes.set(exported.name, { frame, node });
    }
  }
  x.runtime ??= { exports: new Set(), defaults: new Map(), units: new Map(), zeros: new Map(), ratios: new Set(), asWritten: x.asWritten, written: new Set(), own: new Map(), derived: new Map(), colors: new Set(), literalNames: false, ownNames: false, indirect: false, named: new Map(), taken: new Set(), slots: new Map() };
}

/**
 * Resolves every pending `@expose`. A name nothing declares is an error,
 * located at the name, and so are two exports of one name that resolve to
 * different bindings (an export is one custom property the runtime sets) and
 * two names with one JS key ({@link exportKey}); those name the other site.
 */
export function settle<F>(x: ExposedDeclarations<F>): void {
  const pending = x.pending;
  const runtime = x.runtime;
  if (pending.length === 0 || runtime === undefined) {
    return;
  }
  x.pending = [];
  x.pendingNames.clear();
  for (const { node, resolve, at, own, declares } of pending) {
    for (const exported of node.names) {
      const name = exported.name;
      const site = (): string => siteOf(at(exported));
      const hit = resolve(name);
      if (hit === undefined) {
        throw ERR.exposeNotDeclared({ node: exported, ...at(exported), meta: { ...node.spelling, name } });
      }
      const bound = x.bound.get(name);
      if (bound !== undefined && (bound.value !== hit.value || bound.frame !== hit.frame)) {
        throw ERR.exposeConflict({ node: exported, ...at(exported), meta: { ...node.spelling, name, other: bound.site(), otherKeyword: bound.keyword } });
      }

      /* Owner 2026-11-02: two files that each declare and expose a name clash, though an import shares one top level. */
      const declaring = declares.has(name) ? own : undefined;
      const owner = declaring === undefined ? undefined : x.owners.get(name);
      if (owner !== undefined && owner.own !== declaring) {
        throw ERR.exposeConflict({ node: exported, ...at(exported), meta: { ...node.spelling, name, other: owner.site(), otherKeyword: owner.keyword } });
      }
      if (declaring !== undefined && owner === undefined) {
        x.owners.set(name, { own: declaring, site, keyword: node.spelling.keyword });
      }
      const key = exportKey(name);
      const keyed = x.keys.get(key);
      if (keyed !== undefined && keyed.name !== name) {
        throw ERR.exposeKeyConflict({ node: exported, ...at(exported), meta: { ...node.spelling, name, key, other: keyed.name, at: keyed.site(), otherKeyword: keyed.keyword } });
      }
      x.bound.set(name, bound ?? { value: hit.value, frame: hit.frame, site, keyword: node.spelling.keyword });
      x.keys.set(key, keyed ?? { name, site, keyword: node.spelling.keyword });
      runtime.exports.add(name);
      x.bindings.set(hit.value, { name, value: hit.value, frame: hit.frame });
    }
  }
}

/** An assignment of an exposed variable: its name, its value and the frame a read of it evaluates in. */
export interface ExposedWrite<F> {
  readonly name: string;
  readonly value: CallValue;
  readonly frame: F;
}

/**
 * The exposed variable a read that reaches `hit` is of, or undefined. Owner
 * 2026-11-19 (ledger A22): a read refers to the variable, not to one of its
 * values, so one that reaches any assignment of it (`$brand: red` before a later
 * `$brand: blue`, or `$brand := blue`) is its `var()`, with the value that read
 * sees as the fallback. A binding is its value in the frame it was bound in: a
 * mixin's declaration, bound by another call of the mixin, is another binding.
 */
export function exposedName<F>(x: ExposedDeclarations<F>, hit: { readonly value: CallValue; readonly frame: F | null }): string | undefined {
  const name = x.runtime === undefined ? undefined : nameOf(x, hit.value, hit.frame);
  return name === undefined || x.within.has(name) ? undefined : name;
}

/** `hit`, whose reader takes what `name` is bound to, which no `var()` can stand for: an error when that depends on an exposed variable. */
export function structuralHit<F, H extends { readonly value: CallValue; readonly frame: F | null; readonly evaluated: ValueGroup | null } | null | undefined>(hit: H, name: string, e: ExposedLane<F> & { readonly s: { readonly snapshotValues: WeakMap<CallValue, ValueGroup> | undefined } }, reader?: object, given?: string): H {
  if (e.s.exports.runtime !== undefined && hit) {
    const { value } = hit;
    const where = given ?? (isValueSlotArray(value) || value.type === 'List' || value.type === 'Sequence' || isValueBlock(value) ? PARTS : OUTSIDE_VALUE);
    if (exposedName(e.s.exports, hit) !== undefined) {
      rejectRead(e, reader, name, where);
    }
    const bound = hit.evaluated ?? e.s.snapshotValues?.get(value);
    if (bound !== undefined) {
      structural(e, bound, where);
    }
  }
  return hit;
}

function nameOf<F>(x: ExposedDeclarations<F>, value: CallValue, frame: F | null): string | undefined {
  const binding = x.bindings.get(value);
  return binding?.frame !== frame || !x.bound.has(binding.name) || (!isValueSlotArray(value) && value.type === 'MixinCall') ? undefined : binding.name;
}

/**
 * An assignment of `node.name` in frame `owner` whose value `value` is read in
 * `frame`: when an `@expose` of the name binds in `owner`, it assigns the exposed
 * variable ({@link exposedName}). A second one in the same file warns, once
 * per variable: the variable is one, like an exported JavaScript `let` assigned
 * twice, so `set()` sets the value every read follows (owner 2026-11-19, ledger
 * A22). An importer's assignment of a variable a file it imports declares is a
 * deliberate override and does not warn (orchestrator 2026-11-19).
 */
export function exposedWrite<F>(e: ExposedLane<F>, node: VariableDeclaration, owner: F, value: CallValue, frame: F): void {
  const x = e.s.exports;
  const name = node.name;
  const home = x.homes.get(name);
  if (home?.frame !== owner) {
    return;
  }
  const write = { name, value, frame };
  x.bindings.set(value, write);
  x.last.set(name, write);
  const first = x.assigned.get(name);
  if (first === undefined) {
    x.assigned.set(name, node);
  } else if (first !== node) {
    x.assigned.set(name, null);
  }
  const earlier = x.assignedIn.get(name);
  if (earlier === undefined) {
    x.assignedIn.set(name, [node]);
    return;
  }
  if (earlier === null || earlier.includes(node)) {
    return;
  }
  const fileOf = (assignment: VariableDeclaration): unknown => e.s.context?.fileOfNode(assignment) ?? e.s.context?.sourceContext?.file;
  if (!earlier.some(assignment => fileOf(assignment) === fileOf(node))) {
    earlier.push(node);
  } else {
    x.assignedIn.set(name, null);
    e.s.context?.warn(WARN.exposeReassigned({ node, ...callSiteLocation(node, e.s), meta: { ...home.node.spelling, name } }));
  }
}

/** An export's value as the runtime's default: its CSS, a colour's function the runtime does not read ({@link isColorCall}) as the hex it computes to. */
export function defaultText(value: ValueGroup): string {
  const text = emitValue(value);
  return text.includes('(') ? emitValue(colorsAsHex(value)) : text;
}

const colorsAsHex = (v: ValueGroup): ValueGroup =>
  isValueGroupArray(v)
    ? v.map(colorsAsHex)
    : v.type === 'List'
      ? makeList(v.value.map(colorsAsHex), v.sep)
      : v.type === 'Color' && v.raw.includes('(') && !isColorCall(v.raw) ? makeColorRgb(v.rgb, v.alpha, HEX) : v;

/**
 * What each exposed variable holds once the stylesheet is compiled: what its
 * custom property does ({@link noteForm}), whether a read wrote it or not, and,
 * assigned more than once, its last value as the page's own, though a read before
 * a later assignment saw an earlier one (owner 2026-11-19, ledger A22).
 * `evaluate` evaluates a value in its frame. One that fails, or holds no CSS
 * value, is no error where nothing reads it (ledger A4).
 */
export function exportFinals<F>(e: ExposedLane<F>, evaluate: (value: CallValue, frame: F) => MaybePromise<ValueGroup>): MaybePromise<void> {
  const { exports: x, context } = e.s;
  settle(x);
  const { runtime } = x;
  return serialForEach([...x.bound], ([name, bound]) => {
    const { value, frame } = x.last.get(name) ?? bound;
    const again = x.assigned.get(name) === null;
    if (!again && (runtime!.ratios.has(name) || runtime!.written.has(name))) {
      return;
    }
    const final = (): MaybePromise<ValueGroup> => mapMaybe(evaluate(value, frame), (last) => {
      recordForm(e, name, last);
      return last;
    });
    if (again && (runtime!.defaults.has(name) || runtime!.own.has(name))) {
      return mapMaybe(final(), last => recordValue(e, name, last, true));
    }
    const errors = context?.errors.length;
    return mapMaybe(tryStep(() => withWarningsMuted(context, final))(), () => void context?.errors.splice(errors!));
  });
}

/**
 * Excludes `node` in `frame` from lookups while a read evaluates it (`on`), or
 * releases it. While a read evaluates an exposed variable's value, a read of the
 * variable inside it reads the value it reaches (A22): in `$b: $($b + 1)` that is
 * the earlier `$b`'s. Excluding returns the variable it marks, which the release
 * takes back (`entered`).
 */
export function excluding<F>(e: { readonly excluded: Exclusion<F | null>; readonly s: { readonly exports: ExposedState<F> } }, node: CallValue, frame: F | null, on: boolean, entered?: string): string | undefined {
  const { within, runtime } = e.s.exports;
  if (on) {
    exclude(e.excluded, node, frame);
    const name = runtime === undefined ? undefined : nameOf(e.s.exports, node, frame);
    if (name !== undefined) {
      within.set(name, (within.get(name) ?? 0) + 1);
    }
    return name;
  }
  release(e.excluded, node, frame);
  if (entered !== undefined) {
    const depth = within.get(entered)! - 1;
    if (depth === 0) {
      within.delete(entered);
    } else {
      within.set(entered, depth);
    }
  }
  return undefined;
}

/** Sets `name`'s live cell in `owner`'s `cells`, an assignment of the exposed variable when it is one ({@link exposedWrite}). */
export function writeCell(e: ExposedLane<Frame>, cells: Map<string, BindingCell>, cell: BindingCell, owner: Frame): void {
  scopedWrite(owner);
  cells.set(cell.declaration.name, cell);
  if (e.s.exports.runtime !== undefined) {
    exposedWrite(e, cell.declaration, owner, cell.value, cell.valueFrame ?? owner);
  }
}

/** Records `node` as `owner`'s scoped reassignment of its name, an assignment of the exposed variable when it is one ({@link exposedWrite}). */
export function writeReassign(e: ExposedLane<Frame>, owner: Frame, node: VariableDeclaration): void {
  scopedWrite(owner);
  (owner.reassign ??= new Map()).set(node.name, node);
  if (e.s.exports.runtime !== undefined) {
    exposedWrite(e, node, owner, node.value, owner);
  }
}

/** A compile's exports' state, made by {@link holdExports}, and the exports it holds as written. */
export interface ExportHold {
  readonly asWritten: ReadonlySet<string> | undefined;
  exports: Pick<ExposedState<unknown>, 'runtime'> | undefined;
}

/** The exports' state of the compile `hold` is for, holding `hold.asWritten` as written. */
export function holdExports<F>(hold: ExportHold): ExposedState<F> {
  const exports = exposedState<F>(hold.asWritten);
  hold.exports = exports;
  return exports;
}

/**
 * `compile`, once more when it read an export both as a ratio and as written
 * ({@link mixedReads}): one custom property holds one form, and which value
 * each read sees is known only once the stylesheet is compiled (owner
 * 2026-11-19, ledger A22). The second run reports the errors; the first
 * run's warnings are kept and the second's muted, a fatal one excepted.
 */
export function compileHoldingMixed<R>(context: Context | undefined, compile: (hold: ExportHold) => MaybePromise<R>): MaybePromise<R> {
  const errorsBefore = context?.errors.length ?? 0;
  const first: ExportHold = { asWritten: undefined, exports: undefined };
  return mapMaybe(compile(first), (result) => {
    const mixed = first.exports === undefined ? undefined : mixedReads(first.exports);
    if (mixed === undefined) {
      return result;
    }
    context?.errors.splice(errorsBefore);
    return withWarningsMuted(context, () => compile({ asWritten: mixed, exports: undefined }));
  });
}

/** `run`, dropping the warnings it raises but a fatal one. */
export function withWarningsMuted<R>(context: Context | undefined, run: () => MaybePromise<R>): MaybePromise<R> {
  if (context === undefined) {
    return run();
  }
  const was = context.warningsMuted;
  context.warningsMuted = true;
  const restore = (): void => {
    context.warningsMuted = was;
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

/** `@expose` publishes a stylesheet's top-level variables; one in a body (`nested`) is an error. */
export function rejectNestedExpose(node: VariableExpose, nested: boolean, e: ExposedLane<unknown>): void {
  if (nested) {
    throw ERR.exposeNotTopLevel({ node, ...callSiteLocation(node, e.s), meta: node.spelling });
  }
}

/**
 * What a ruleset argument's body holds that it cannot write, for its error. An
 * `@expose` there (an `each()` body) is one below the top level and raises so.
 */
export function argumentStatementKind(rule: Statement, e: ExposedLane<unknown>): string {
  if (rule.type === 'VariableExpose') {
    rejectNestedExpose(rule, true, e);
  }
  return `a ${rule.type}`;
}
