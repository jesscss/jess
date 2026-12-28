/**
 * Module namespaces at a member read: how a read tells a namespace binding from
 * a variable or property of the same name (ledger R17, R18), and the coded
 * diagnostics it raises when it cannot (R7), and the diagnostic for a reference
 * that reads nothing. The reader is the serializer's
 * reference resolution; this module holds the decisions so the resolver only
 * calls them.
 *
 * HARD MODULE BOUNDARY: types from the serializer, values from the AST and the
 * error layer only.
 */
import type { Context } from '../context.js';
import { ERR } from '../error/diagnostics.js';
import { JessError } from '../error/jess-error.js';
import { callSiteLocation } from './call-site-location.js';
import { isQuote, stringEnd } from './css-syntax.js';
import { isAnonymousMixin, isMixinCall, isValueSlotArray } from './css-grammar-helpers.js';
import { callArg, declarationReference, funcCall, lookupStep, reference, referenceCall } from './nodes.js';
import type { CallArg, CallValue, FunctionCall, MixinDefinition, ModuleImport, Reference, ReferenceCall, Ruleset, Statement, StyleImport, ValueNode, ValueSlot } from './nodes.js';
import { lambdaResultValue } from './value-lambda.js';
import type { AtRuleBlock, AtRuleStatement, UnknownAtRuleBlock } from './at-rule.js';
import { moduleForm } from './module-values.js';
import { NO_SPAN, sourceEndOf, sourceStartOf, withSourceSpan } from './provenance.js';
import type { Frame } from './serialize.js';
import type { Fn } from './functions/types.js';

/** The import statement that bound a namespace, and the script module it loaded, if it loaded one. */
export interface NamespaceImport {
  readonly site: object;
  readonly module: Readonly<Record<string, unknown>> | undefined;
}

/** What these decisions read from the render session. */
export interface NamespaceSession {
  /** Each module namespace binding (`@use … as ns`, `@-compose … as ns`) → the import that bound it. */
  namespaceImports: WeakMap<object, NamespaceImport> | undefined;
  readonly context: Context | undefined;

  /** The last lookup step that read nothing, noted where the resolver returns no value (see {@link stepMissed}). */
  missedStep: StepMiss | undefined;
}

/** A reference's lookup step that read nothing; `key` is the key it evaluated to (`[@k]`), when it was not written literally. */
export interface StepMiss {
  readonly node: Reference;
  readonly step: number;
  readonly key: string | undefined;
}

/** The serializer's variable read (`resolveVarRef`). */
export type VarLookup<L> = (frame: Frame | null, name: string, lookup: 'live' | 'scoped', e: L) => { value: CallValue; frame: Frame } | undefined;

/** A lane, as far as these decisions use one. */
export interface NamespaceLane {
  readonly s: NamespaceSession;
}

/** A reference read that failed: the reference, the frame it was read in, the variable read, and whether it was optional. */
export interface MemberRead<L> {
  readonly node: Reference;
  readonly frame: Frame | null;
  readonly lookup: VarLookup<L>;
  readonly optional: boolean;
}

/** Record `binding` as the namespace `site` (the import) bound to `module`. */
export function recordNamespace(s: NamespaceSession, binding: object, site: object, module?: Readonly<Record<string, unknown>>): void {
  (s.namespaceImports ??= new WeakMap()).set(binding, { site, module });
}

/**
 * [R17] Whether a `$` head's first member read beside a same-named property
 * reads the namespace: a namespace is bound only at the root, where no property
 * can be declared, so the two are never candidates for one name (owner
 * 2026-10-28). A bare `$.color` reads no member of a module and stays R7's
 * ambiguity.
 */
export function readsNamespaceMember(node: Reference, binding: CallValue, s: NamespaceSession): boolean {
  return node.steps.length >= 2 && s.namespaceImports?.has(binding) === true;
}

/** [R7] Two candidates for one member name in one surface: a coded diagnostic at the read. */
export function ambiguousMember(node: object, symbol: string, s: NamespaceSession): never {
  throw ERR.ambiguousMember({ node, ...callSiteLocation(node, s), meta: { symbol } });
}

/**
 * [R18] The member read at `stepIndex` failed. When it is a dot member read
 * (`math.$pi`, `$ns.name`, `@ns.name`) right after a head that is a variable,
 * not a namespace, and that variable hides a namespace of the same name in an
 * outer scope, report that, naming both, at the read (owner 2026-10-29). A call
 * through the head (`$ns.fn()`) and a bracket key (`$m[k]`, which
 * `map.get($m, k)` lowers to) are not member reads. Resolution is unchanged:
 * the variable is what was read. Returns `null`, the failed read, otherwise.
 */
export function hiddenNamespace<L extends NamespaceLane>(read: MemberRead<L>, stepIndex: number, e: L): null {
  const { node } = read;
  const base = node.base;
  const imports = e.s.namespaceImports;
  if (read.optional || imports === undefined || isValueSlotArray(base) || base.type !== 'Lookup') {
    return null;
  }
  const head = base.kind === 'var' && stepIndex === 0 ? base : base.kind === 'entry' && stepIndex === 1 ? node.steps[0] : undefined;
  const member = node.steps[stepIndex];
  if (head?.type === 'Call' || typeof head?.name !== 'string' || member?.type !== 'LookupStep' || member.kind !== 'member' || typeof member.name !== 'string'
    || node.steps[stepIndex + 1]?.type === 'Call') {
    return null;
  }
  const local = read.lookup(read.frame, head.name, head.type === 'Lookup' ? head.scope : 'scoped', e);
  const outer = local === undefined || imports.has(local.value) || !local.frame.parent
    ? undefined
    : read.lookup(local.frame.parent, head.name, 'scoped', e);
  const site = outer === undefined ? undefined : imports.get(outer.value)?.site;
  if (site === undefined) {
    return null;
  }
  const bound = callSiteLocation(site, e.s);
  const at = sourceStartOf(node) === NO_SPAN ? base : node;
  throw ERR.namespaceShadowed({
    node: at,
    ...callSiteLocation(at, e.s),
    meta: {
      local: head.type === 'Lookup' ? head.raw : `$${head.name}`,
      name: head.name,
      at: bound.line === undefined ? 'the root' : `${bound.line}:${bound.column}`
    }
  });
}

/**
 * A member read that found nothing: {@link hiddenNamespace} when it applies,
 * else {@link keyNotFound} at the read, or `symbol` when its key cannot be
 * read from the written chain.
 */
export function memberNotFound<L extends NamespaceLane>(read: MemberRead<L>, stepIndex: number, key: string | undefined, symbol: string, e: L): never {
  hiddenNamespace(read, stepIndex, e);
  keyNotFound(read.node, { node: read.node, step: stepIndex, key }, symbol, e);
}

/**
 * Notes that `node`'s lookup `step` read nothing, so its error can name the key.
 * The resolver returns this `null` wherever such a read ends; a later read that
 * misses overwrites it, and {@link chainNotFound} reads it only for its own node.
 */
export function stepMissed(s: NamespaceSession, node: Reference, step: number, key?: string): null {
  s.missedStep = { node, step, key };
  return null;
}

/** A member read on a value with no members to read: {@link hiddenNamespace} when it applies, else the noted miss. */
export function receiverMissed<L extends NamespaceLane>(read: MemberRead<L>, stepIndex: number, e: L): null {
  hiddenNamespace(read, stepIndex, e);
  return stepMissed(e.s, read.node, stepIndex);
}

/**
 * A reference that read nothing, as `resolve/name-not-found`: an unbound
 * variable or property head (`unbound`) is named as written (`@nope`,
 * `$^nope`); a lookup step that missed names its key and what it was read in
 * ({@link keyNotFound}), a bound `[@k]` by what `keyOf` evaluates it to
 * (`@k: b` → `b`; `undefined` keeps it as written, as for `[$p]`); any other
 * reference is named whole.
 */
export function chainNotFound(
  at: object,
  node: Reference,
  unbound: string | undefined,
  keyOf: (key: ValueNode) => string | undefined,
  e: NamespaceLane
): never {
  const head = unbound === undefined ? -1 : node.raw.indexOf(unbound);
  if (unbound !== undefined) {
    throw ERR.nameNotFound({ node: at, ...callSiteLocation(at, e.s), meta: { symbol: head < 0 ? node.raw : node.raw.slice(0, head + unbound.length) } });
  }
  const missed = e.s.missedStep;
  e.s.missedStep = undefined;
  if (missed?.node === node) {
    const step = node.steps[missed.step];
    keyNotFound(at, {
      node,
      step: missed.step,
      key: missed.key ?? (step?.type === 'LookupStep' && typeof step.name === 'object' ? heldKey(keyOf, step.name) : undefined)
    }, node.raw, e);
  }
  throw ERR.nameNotFound({ node: at, ...callSiteLocation(at, e.s), meta: { symbol: node.raw } });
}

/**
 * What a bracket's variable holds, for the message only, a string by its
 * text (`@k: "b"` → `b`). A value with no text (a ruleset) or a key that fails
 * to evaluate (a mixin reference) keeps the key as written, so the miss is
 * never replaced by another error.
 */
function heldKey(keyOf: (key: ValueNode) => string | undefined, key: ValueNode): string | undefined {
  try {
    const text = keyOf(key);
    return (text !== undefined && isQuote(text[0]) && stringEnd(text, 0) === text.length - 1 ? text.slice(1, -1) : text) || undefined;
  } catch {
    return undefined;
  }
}

/**
 * A lookup step read nothing: `"b" is undefined in "@map[a]"`. The brackets or
 * dot are the lookup, so the key is what they hold as written, or the key it
 * evaluated to (`[@k]` with `@k: b` → `b`). A chain whose steps its written
 * text does not show is named by `fallback`.
 */
function keyNotFound(at: object, { node, step, key }: StepMiss, fallback: string, e: NamespaceLane): never {
  const starts = segmentStarts(node.raw);
  let shown = node.steps.length;
  while (shown > step + 1 && node.steps[shown - 1]?.type === 'Call' && !node.raw.endsWith(')')) {
    shown--;
  }
  const first = starts.length - shown;
  const start = starts[first + step];
  if (first < 0 || !start) {
    throw ERR.nameNotFound({ node: at, ...callSiteLocation(at, e.s), meta: { symbol: key ?? fallback } });
  }
  const written = node.raw.slice(start, starts[first + step + 1] ?? node.raw.length);
  throw ERR.nameNotFound({
    node: at,
    ...callSiteLocation(at, e.s),
    meta: { symbol: key ?? (written.charCodeAt(0) === 91 ? written.slice(1, -1).trim() : written.slice(1)), in: node.raw.slice(0, start) }
  });
}

/**
 * Where each segment of an authored chain starts: the head at 0, then each `[`,
 * `(` or `.` outside brackets, quotes and escapes. Its last segments are the
 * reference's steps.
 * ponytail: steps carry no source text, so the message splits `raw`; when the
 * parser records a span per step, read that instead.
 */
function segmentStarts(raw: string): number[] {
  const starts = [0];
  let depth = 0;
  for (let i = 1; i < raw.length; i++) {
    const c = raw[i];
    if (c === '\\') {
      i++;
    } else if (isQuote(c)) {
      i = stringEnd(raw, i);
    } else if (c === '[' || c === '(') {
      if (depth++ === 0) {
        starts.push(i);
      }
    } else if (c === ']' || c === ')') {
      depth--;
    } else if (c === '.' && depth === 0) {
      starts.push(i);
    }
  }
  return starts;
}

/** Whether a call is spelled `ns.fn(…)`, which only `.scss` parses as one name. An escaped dot is part of an identifier. */
export function isNamespaceCall(name: string): boolean {
  const dot = name.indexOf('.');
  return dot > 0 && name.charCodeAt(dot - 1) !== 92;
}

/**
 * The call a module member reference makes. It carries the reference's span (its
 * head's, where only the head has one), so a failure is named where the call was
 * written.
 */
function moduleReferenceCallNode(node: Reference, name: string, args: CallArg<ValueSlot>[]): FunctionCall {
  const call = funcCall(name, args);
  const written = sourceStartOf(node) === NO_SPAN && !isValueSlotArray(node.base) ? node.base : node;
  call._s = sourceStartOf(written);
  call._e = sourceEndOf(written);
  return call;
}

/**
 * The module member a reference calls: a function, or a special form the
 * module declares ({@link moduleForm}), whose spelling `form` is.
 */
export interface ModuleMemberCall {
  readonly name: string;
  readonly call: ReferenceCall;
  readonly fn: Fn | undefined;
  readonly form: string | undefined;
}

/**
 * The special form `@name.if(…)` calls, where `binding`, what `name` is bound to,
 * is a module that declares it. A `.q(…)` read on after the call is the next
 * statement, where the `;` between them is missing.
 */
export function moduleFormCall(name: string, [member, call, next]: Reference['steps'], binding: CallValue, s: NamespaceSession): ModuleMemberCall | undefined {
  if (member?.type !== 'LookupStep' || member.kind !== 'member' || typeof member.name !== 'string' || call?.type !== 'Call'
    || (next !== undefined && (next.type !== 'LookupStep' || next.kind !== 'member'))) {
    return undefined;
  }
  const form = moduleForm(s.namespaceImports?.get(binding)?.module, member.name.toLowerCase());
  return form === undefined ? undefined : { name: `${name}.${member.name}`, call, fn: undefined, form };
}

/** A module member's call that no value or statement can come of is an error where it is written, never CSS (ledger J1). */
export function rejectModuleCall(node: Reference, { name }: ModuleMemberCall, reason: string, s: NamespaceSession): never {
  throw ERR.invalidFunction({ node, ...callSiteLocation(node, s), meta: { name, reason } });
}

/**
 * `@less.each(…)` that the grammar could not read as a call, by its arguments or
 * by what follows them, is an at-rule named `@less`. Where that name is a
 * module's it can only be that call, so it is an error, never CSS (ledger J1).
 * So is `@rules()` or `@map[@key]()` with no `;`, where the name is a variable: no
 * CSS at-rule opens with an empty `()` (owner 2026-12-26). And so is
 * `@theme > .m();`, a namespace's spelling (`#ns > .m()`) on a module's name.
 */
export function rejectUnreadCall<L extends NamespaceLane>(node: AtRuleBlock | AtRuleStatement | UnknownAtRuleBlock, frame: Frame | null, lookup: VarLookup<L>, e: L): void {
  const { prelude } = node;
  if (prelude === null) {
    return;
  }
  const first = typeof prelude === 'object' && prelude.type === 'Interpolation' ? prelude.parts[0] : undefined;
  const head = typeof prelude === 'string' ? prelude : prelude.type === 'Any' ? prelude.raw : first !== undefined && 'lit' in first ? first.lit : '';
  const combined = head.startsWith('>');
  const member = /^(?:>\s*)?\.([^\s.;()[\]{}]+)/.exec(head)?.[1];
  const name = node.name.slice(1);
  const site = typeof prelude === 'object' && sourceStartOf(node) === NO_SPAN ? prelude : node;
  if (/^(?:\[[^\]]*\]\s*)*\((?:\s|\/\*[^]*?\*\/)*\)/.test(head)) {
    if (frame !== null && lookup(frame, name, 'scoped', e) !== undefined) {
      throw ERR.invalidFunction({ node: site, ...callSiteLocation(site, e.s), meta: { name: `@${name}`, reason: 'expected a call that ends with `;`' } });
    }
    return;
  }
  if (e.s.namespaceImports === undefined) {
    return;
  }
  let imported: NamespaceImport | undefined;

  /* Out to the root, which holds the module where a variable hides it: such a call would be CSS otherwise. */
  for (let at = member === undefined ? null : frame; at && imported === undefined; at = at.parent) {
    const bound = lookup(at, name, 'scoped', e);
    imported = bound === undefined ? undefined : e.s.namespaceImports.get(bound.value);
  }
  if (member === undefined || imported === undefined) {
    return;
  }
  const form = moduleForm(imported.module, member.toLowerCase());
  throw ERR.invalidFunction({
    node: site,
    ...callSiteLocation(site, e.s),
    meta: { name: `${name}.${member}`, reason: `expected ${form !== undefined ? `\`${form}\`` : combined ? `\`@${name}.${member}(…);\`, with no \`>\`` : 'a call that ends with `;`'}` }
  });
}

/** The call a reference to a module's member makes, its arguments the reference's. */
export function moduleCallNode(node: Reference, selected: ModuleMemberCall, s: NamespaceSession): FunctionCall {
  const { name, call, form } = selected;
  return moduleReferenceCallNode(node, form === undefined ? name : name.slice(name.indexOf('.') + 1), call.args.map((arg) => {
    if (isMixinCall(arg.value)) {
      return rejectModuleCall(node, selected, 'a mixin call is not an argument it takes', s);
    }
    return callArg(arg.value, arg.name, arg.spread, arg.sigil);
  }));
}

/**
 * A `.scss` call `ns.fn(…)` that no imported function answers, as a read of the
 * member `fn` of the module `ns`: the chain `ns.$var` is built as. So a
 * stylesheet's `@function` is invoked, and a member or a namespace that does not
 * exist is `resolve/name-not-found`.
 */
export function namespaceMemberCall(node: FunctionCall): Reference {
  const { name } = node;
  const dot = name.indexOf('.');
  const span = { start: sourceStartOf(node), end: sourceEndOf(node) };
  return withSourceSpan(reference(
    withSourceSpan(declarationReference('$'), span),
    [lookupStep('member', name.slice(0, dot)), lookupStep('member', name.slice(dot + 1)), referenceCall(node.args)],
    name
  ), span);
}

/* A usable module namespace identifier (the same ident shape the grammars use). */
const MODULE_NAMESPACE_IDENT = /^-?[_a-zA-Z\u0080-\uFFFF][-_a-zA-Z0-9\u0080-\uFFFF]*$/;

/**
 * The auto-derived `@compose`/`@use` namespace: Sass's default-namespace rule
 * applied to the SPECIFIER STRING the author wrote (never the plugin-resolved
 * path). Take the last `/`-segment, strip a trailing file extension, strip a
 * leading `_` partial marker or `#` package-import marker. `./foo.less` → `foo`,
 * `#sass/map` → `map`, `#less` → `less`, `@co/design-tokens` → `design-tokens`,
 * `./_theme.scss` → `theme`. Returns
 * `null` when the result is not a usable identifier — the author must then
 * spell an explicit `as <name>`.
 */
export function deriveModuleNamespace(specifier: string): string | null {
  /* Last `/`-segment, then strip a trailing `.ext` (only when a name precedes the
     dot) and a leading `_` or `#` marker. Regex-based, as it was in `serialize.ts`, whose
     diagnostic cold-path guard bans `lastIndexOf`. */
  const segment = /[^/]*$/.exec(specifier)?.[0] ?? specifier;
  const withoutExt = segment.replace(/^(.+)\.[^.]+$/, '$1');
  const base = withoutExt.startsWith('_') || withoutExt.startsWith('#') ? withoutExt.slice(1) : withoutExt;
  return MODULE_NAMESPACE_IDENT.test(base) ? base : null;
}

/** Whether `name` is a variable a composed module gives its importer: not one of its own namespaces, or one it has from an `as *` compose of its own. */
export function hasVariableMember({ declIndex, activation }: Frame, name: string, s: NamespaceSession): boolean {
  return declIndex?.byName.get(name)?.some(({ value }) => activation?.bindingValueFrames?.has(value) !== true && s.namespaceImports?.has(value) !== true) === true;
}

/** Each {@link hasVariableMember} name, at its first declaration. */
export function composedVariableMembers(module: Frame, s: NamespaceSession): string[] {
  return [...module.declIndex?.byName.keys() ?? []].filter(name => hasVariableMember(module, name, s));
}

/** Whether a rule or mixin found in a module's frame is the module's, not one it has from an `as *` compose of its own. */
export function isOwnMember(module: Frame, member: MixinDefinition | Ruleset): boolean {
  let home = module.activation?.mixinHomes?.get(member) ?? module;
  while (home !== module && home.parent !== null) {
    home = home.parent;
  }
  return home === module;
}

/**
 * A `@compose` stylesheet module exports no functions: `.name(args)` on its
 * namespace is a mixin call, which is a statement (ledger A8, R6 §D.3). So a
 * call on one of its members outside a statement is an error, never a silently
 * dropped call — unless the member is a value lambda (a block yielding
 * `result:`, which is what a dialect function lowers to). A `symbol` that is
 * neither a `value` nor one of the module's `mixins` is reported as undefined, elsewhere.
 */
export function rejectComposedMemberCall(node: Reference, value: CallValue | undefined, symbol: string, mixins: ReadonlyMap<string, unknown> | undefined, s: NamespaceSession): void {
  if (value === undefined && mixins?.has(`.${symbol}`) !== true && mixins?.has(`#${symbol}`) !== true) {
    return;
  }
  if (value !== undefined && !isValueSlotArray(value) && value.type === 'AnonymousMixin'
    && lambdaResultValue(value.rules) !== undefined) {
    return;
  }
  const reason = !isValueSlotArray(node.base) && node.base.type === 'Lookup' && node.base.kind === 'entry'
    ? `"${symbol}" is not a function of this module, so it cannot be called.`
    : `"${symbol}" cannot be called as a value: a @compose stylesheet module has no member functions `
      + '(its `.name()` is a mixin call, a statement or read with `[@name]`); functions come from @use script modules.';
  throw new JessError({
    code: 'eval/invalid-function',
    phase: 'eval',
    node,
    ...callSiteLocation(node, s),
    summary: 'Invalid function call',
    reason,
    meta: { name: symbol, reason }
  });
}

/**
 * A `@compose` anywhere but the top level of a stylesheet: inside a ruleset, an at-rule
 * block, a mixin, detached-ruleset, guard or loop body (owner 2026-10-09: `@compose` is
 * document-root only). A sheet `@import`ed inside such a body is evaluated there, so its
 * own `@compose` is not at the top level either. The walk tells the body from the frame
 * it evaluates in ({@link Frame.outputOf}, {@link Frame.importScope}); the import planner,
 * which walks the root and its at-rule blocks, from the at-rule context it is in.
 */
export function composeNotTopLevel(node: StyleImport, s: NamespaceSession): JessError {
  return ERR.composeNotTopLevel({ node, ...callSiteLocation(node, s), meta: { keyword: node.name, importKeyword: node.name.startsWith('@-') ? '@-import' : '@import' } });
}

/**
 * A control block's body runs in its container's frame, so no frame tells a `@compose`
 * in it from one at the top level: the body is asked instead, and returned.
 */
export function withoutCompose(rules: Statement[], s: NamespaceSession): Statement[] {
  for (const rule of rules) {
    if (rule.type === 'StyleImport' && rule.mode === 'compose') {
      throw composeNotTopLevel(rule, s);
    }
  }
  return rules;
}

/**
 * Two imports of one stylesheet that give different files the same name
 * (`@compose "./a/theme"; @compose "./b/theme";`) are an error: a read could
 * only ever reach one of them. `file` is the one `node` loaded. A forwarded
 * module (`@forward`) gives this stylesheet no name.
 */
export function claimModuleName(taken: Map<string, ClaimedName>, node: StyleImport | ModuleImport, file: string | undefined, s: NamespaceSession): void {
  const path = modulePath(node);
  const name = path === null || (node.type === 'ModuleImport' && node.mode === 'from') ? node.namespace : node.namespace ?? deriveModuleNamespace(path);
  if (name === null || name === '*' || (node.type === 'StyleImport' && node.forward === true)) {
    return;
  }
  const first = taken.get(name);
  const claim = { path: path ?? '', file: file ?? path ?? '' };
  if (first === undefined) {
    taken.set(name, claim);
  } else if (first.file !== claim.file) {
    throw ERR.moduleNameTaken({ node, ...callSiteLocation(node, s), meta: { name, path: claim.path, first: first.path } });
  }
}

/** A module that has a name in a stylesheet: the path it is written with, and the file that is. */
export interface ClaimedName {
  readonly path: string;
  readonly file: string;
}

/** The path an import writes, or null for one made by interpolation. */
function modulePath(node: StyleImport | ModuleImport): string | null {
  const target = node.type === 'ModuleImport' ? node.path : node.target;
  return target.type === 'Quoted' && target.interp === null ? target.value : null;
}

/** A configuration (`with`, `set`) a composed module cannot take. */
export function moduleConfigRejected(node: StyleImport, message: string, name: string, s: NamespaceSession): JessError {
  return new JessError({
    code: 'eval/module-config-rejected',
    phase: 'eval',
    node,
    ...callSiteLocation(node, s),
    summary: message,
    reason: message,
    meta: { reason: message, name }
  });
}

export function alreadyLoadedUnconfigured(node: StyleImport, specifier: string, s: NamespaceSession): JessError {
  return moduleConfigRejected(
    node,
    `Module "${specifier}" was already loaded without configuration; only the first import of a module can configure it with "set".`,
    specifier,
    s
  );
}
