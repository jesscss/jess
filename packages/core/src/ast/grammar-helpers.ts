/**
 * Reducer helpers shared verbatim by the four dialect grammars.
 *
 * A grammar reduction is compiled by the parseman macro plugin, and the plugin
 * can only carry a name a reduction reads if that name has provenance — a
 * module it can name in an import manifest. A helper declared module-privately
 * inside `grammar.ts` is a free binding with no source, which is why the
 * canonical-AST constructors (`keyword`, `withBodySpan`, ...) already live in
 * this package and are imported rather than redeclared. These helpers are the
 * same category: they wrap those constructors, or read the raw parseman child
 * shape, and every dialect needs the identical definition.
 *
 * ADMISSION TEST — a helper belongs here only when it is **byte-identical** in
 * the grammars that declare it. A helper that differs between dialects is
 * drift, not a merge candidate: unifying it silently would change parsing.
 * Dialect-specific helpers stay in their own `grammar.ts`.
 */
import { isNameCode, isQuote, preludeUrlToken, stringEnd } from './css-syntax.js';
import { any, keyword, NULL_NODE, pseudoHasInterp, selectorBranchCanonical, selectorBranchComponents, selectorBranchHasAmpersand, selectorBranchHasInterp, selectorCapture } from './nodes.js';
import { NO_SPAN, sourceEndOf, sourceStartOf, withBodySpan } from './provenance.js';
import type {
  Any,
  ComplexSelector,
  ForBinding,
  Keyword,
  ModuleImport,
  Null,
  SelectorBranch,
  SelectorCapture,
  SelectorList
} from './nodes.js';

/** The `{ start, end }` offset pair parseman hands a reduction. */
export type SourceSpan = { readonly start: number; readonly end: number };

/** A raw parseman child that still carries its own span. */
export type SpannedToken = { readonly value: unknown; readonly span: SourceSpan };

/** A reduced child whose payload is its literal text. */
export type Token = { readonly value: string };

export function isSpannedToken(value: unknown): value is SpannedToken {
  return typeof value === 'object'
    && value !== null
    && 'value' in value
    && 'span' in value
    && typeof value.span === 'object'
    && value.span !== null
    && 'start' in value.span
    && 'end' in value.span
    && typeof value.span.start === 'number'
    && typeof value.span.end === 'number';
}

/** Whether a reduced child is a token. A node whose content is text (`Keyword`, `Quoted`) has a `type` and is none. */
export function isToken(value: unknown): value is Token {
  return typeof value === 'object' && value !== null && !('type' in value) && 'value' in value && typeof value.value === 'string';
}

/**
 * The interior of a `{ ... }` body, taken from the brace tokens' own spans.
 *
 * This exists for the renderer, not for diagnostics: trivia captured INSIDE a
 * ruleset is replayed against the owner's BODY span, so a block-bearing node
 * with no body span silently drops every comment authored inside it. The four
 * dialects must agree on where a body starts and ends.
 */
export function bodySpanFromRaw(rawChildren: readonly unknown[]): SourceSpan | undefined {
  /* The first `{` from the front and the last `}` from the back: the body between them is not read. */
  let start: number | undefined;
  for (const child of rawChildren) {
    if (isSpannedToken(child) && child.value === '{') {
      start = child.span.end;
      break;
    }
  }
  if (start === undefined) {
    return undefined;
  }
  for (let index = rawChildren.length - 1; index >= 0; index--) {
    const child = rawChildren[index];
    if (isSpannedToken(child) && child.value === '}') {
      const end = child.span.start;
      return end < start ? undefined : { start, end };
    }
  }
  return undefined;
}

export function withBlockBody<T extends object>(node: T, rawChildren: readonly unknown[]): T {
  const span = bodySpanFromRaw(rawChildren);
  return span === undefined ? node : withBodySpan(node, span);
}

/** The last code unit of the string, escape or block comment opening at `at`, or `at` when none does. */
function opaqueRunEnd(text: string, at: number): number {
  const char = text[at]!;
  if (isQuote(char)) {
    return stringEnd(text, at);
  }
  if (char === '\\') {
    return at + 1;
  }
  if (char !== '/' || text[at + 1] !== '*') {
    return at;
  }
  let end = at + 3;
  while (end < text.length && !(text[end - 1] === '*' && text[end] === '/')) {
    end++;
  }
  return end;
}

/**
 * Where in prelude bytes a dialect's interpolations start, ascending. A reader that
 * rewrites the bytes moves each offset with the character it names, so nothing has to
 * look for the interpolation in the result.
 */
export type PreludeMarks = number[];

/** Shift by `by` each mark up to `to`, the end of a run about to be copied; answers the next unmoved mark. */
function moveMarks(marks: PreludeMarks, next: number, to: number, by: number): number {
  let at = next;
  while (at < marks.length && marks[at]! <= to) {
    marks[at] = marks[at]! + by;
    at++;
  }
  return at;
}

/** Collapse every whitespace run to one space, leaving strings, escapes, block comments and other characters alone. */
export function semanticGapText(text: string, marks: PreludeMarks = []): string {
  let out = '';
  let inGap = false;
  let mark = 0;
  for (let at = 0; at < text.length; at++) {
    const char = text[at]!;
    if (char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '\f') {
      if (!inGap) {
        out += ' ';
        inGap = true;
      }
      continue;
    }
    inGap = false;
    const end = opaqueRunEnd(text, at);
    mark = moveMarks(marks, mark, end, out.length - at);
    out += char;
    while (at < end && at + 1 < text.length) {
      at++;
      out += text[at]!;
    }
  }
  return out;
}

export { preludeUrlToken };
const lineComment = /\/\/[^\n\r]*/y;

/**
 * The bytes of a call head with each `//` line comment, which its grammar read as trivia,
 * replaced by a space. A string, an escape, a block comment or an unquoted `url(…)`, which
 * CSS Syntax 3 reads as one token, holds none.
 */
export function withoutLineComments(text: string): string {
  let out = '';
  for (let at = 0; at < text.length; at++) {
    const char = text[at]!;
    let end = opaqueRunEnd(text, at);
    if (char === 'u' || char === 'U') {
      preludeUrlToken.lastIndex = at;
      end = preludeUrlToken.test(text) ? preludeUrlToken.lastIndex - 1 : at;
    } else if (char === '/' && text[at + 1] === '/') {
      lineComment.lastIndex = at;
      lineComment.test(text);
      out += ' ';
      at = lineComment.lastIndex - 1;
      continue;
    }
    out += char;
    while (at < end) {
      at++;
      out += text[at]!;
    }
  }
  return out;
}

/** Whether these prelude bytes hold a `@{`, outside an escape or a block comment. */
export function holdsInterpolationOpener(text: string): boolean {
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (char === '@' && text[at + 1] === '{') {
      return true;
    }
    if (char === '\\' || (char === '/' && text[at + 1] === '*')) {
      at = opaqueRunEnd(text, at);
    }
  }
  return false;
}

/**
 * A `@charset` prelude (css-syntax-3 §3.2): its `charset` field, the quoted
 * string as authored, which a dialect reduces to text or to a {@link Token}.
 */
export function charsetPreludeFrom(fields: Readonly<Record<string, unknown>> | undefined): Any {
  const capture = fields?.charset;
  const quoted = typeof capture === 'object' && capture !== null && 'value' in capture ? capture.value : undefined;
  if (typeof quoted !== 'string' && !isToken(quoted)) {
    throw new TypeError('A @charset prelude lost its string.');
  }
  return any(typeof quoted === 'string' ? quoted : quoted.value);
}

/**
 * A value-position identifier, with `null` recognised as the LITERAL it is in
 * `.scss` and `.jess` (§4.3) rather than as an identifier that happens to spell
 * one.
 *
 * The GRAMMAR decides this, not core: in those dialects `null` is the absent
 * VALUE — a declaration holding it is dropped, a list drops it, `1 + null` is
 * `1`, and `@if null` takes the false branch — while `b: null` in `.css`/`.less`
 * is an ordinary identifier that must pass through verbatim. Core sees a `Null`
 * node and never asks which dialect produced it; sniffing `src` at materialize
 * time (the route `true`/`false` take, where every dialect agrees) could not
 * tell the two apart.
 *
 * Author-written `null` mints the EXPLICIT literal: the shared `NULL_NODE`
 * leaf, which materializes to `makeNull(true)`.
 *
 * Only a value-position identifier terminal calls this. The identifier
 * positions that must keep reading `null` as a NAME — a media/container name,
 * an `@import layer(…)` name, a `@counter-style` / `@keyframes` name, a static
 * `@supports` operand — reference `g.Keyword` directly.
 */
export function keywordOrNull(src: string): Keyword | Null {
  return src === 'null' ? NULL_NODE : keyword(src);
}

export function isForBinding(value: unknown): value is ForBinding {
  if (typeof value !== 'object' || value === null || !('kind' in value)) {
    return false;
  }
  if (value.kind === 'single') {
    return 'name' in value && typeof value.name === 'string';
  }
  return (value.kind === 'comma' || value.kind === 'bracket' || value.kind === 'tuple')
    && 'names' in value && Array.isArray(value.names)
    && value.names.every(name => name === undefined || typeof name === 'string');
}

export function isComplexSelector(value: unknown): value is ComplexSelector {
  return typeof value === 'object' && value !== null
    && 'type' in value && value.type === 'ComplexSelector'
    && 'value' in value && Array.isArray(value.value);
}

export function isRelativeSelector(value: unknown): value is Extract<SelectorBranch, { readonly type: 'RelativeSelector' }> {
  return typeof value === 'object' && value !== null
    && 'type' in value && value.type === 'RelativeSelector'
    && 'value' in value && Array.isArray(value.value);
}

export function isModuleImport(value: unknown): value is ModuleImport {
  return typeof value === 'object' && value !== null && 'type' in value && value.type === 'ModuleImport';
}

/*
 * Selector capture (ledger P49), shared by the `.less` and `.jess` grammars.
 *
 * `selector(` reads the selector list as far as it can, then — only where the
 * next token is not `)` — the rest of the argument as one opaque token. A
 * capture with no rest is the selector list; anything else is an error at the
 * argument (P45), and the value is the call as written.
 */

/** A raw child holding written text — not a selector node, not a padding run. */
function isWrittenToken(child: unknown): child is Token {
  return isToken(child) && child.value.trim() !== '';
}

/** The written token between a construct's opening and closing delimiter tokens, if any. */
function writtenTokenBetween(children: readonly unknown[]): Token | undefined {
  for (let index = 1; index < children.length - 1; index += 1) {
    const child = children[index];
    if (isWrittenToken(child)) {
      return child;
    }
  }
  return undefined;
}

function isSelectorListChild(child: unknown): child is SelectorList {
  return typeof child === 'object' && child !== null && 'type' in child && child.type === 'SelectorList';
}

/**
 * What a dialect's selector-list production read a selector string into, as Sass's
 * `selector.parse()` takes it (`read` is `undefined` when the string was not a whole
 * selector list): each selector's compound selectors and combinators. Throws Dart
 * Sass's message for a string that is not a selector list, or that holds `&`.
 */
export function selectorStringComponents(read: unknown): string[][] {
  const branches = isSelectorListChild(read) ? read.selectors : undefined;
  if (branches === undefined || branches.some(selectorBranchHasInterp)) {
    throw new TypeError('$selector: expected selector.');
  }
  if (branches.some(selectorBranchHasAmpersand)) {
    throw new TypeError('$selector: Parent selectors aren\'t allowed here.');
  }
  return branches.map(selectorBranchComponents);
}

/** The one leaf a scan matched, with its span: the opaque rest of a recovered construct. */
export function scannedLeaf(children: readonly unknown[]): SpannedToken & Token {
  const leaf = children[0];
  if (!isSpannedToken(leaf) || !isToken(leaf)) {
    throw new TypeError('A scan produced no leaf.');
  }
  return leaf;
}

/**
 * What `selector(…)` holds when its argument is not a selector list: where to
 * report it — the rest the list could not read, without its trailing padding,
 * or the whole call when the argument holds nothing — and the call, written
 * as a capture prints (the list canonical, the rest as written), or
 * `undefined` where the list reads an interpolation, which has no canonical
 * spelling: the call is then kept as authored (`authoredSource`).
 */
export interface SelectorCaptureProblem {
  readonly start: number;
  readonly end: number;
  readonly written: string | undefined;
}

/**
 * The capture a `selector(` reduction built, or the problem to report. A
 * capture holds its list as text, so it cannot hold an interpolation, which a
 * `:is()` / `:where()` item reads (`selector(.a:is(@{x}))`): that is reported
 * at the item.
 */
export function selectorCaptureOf(children: readonly unknown[], span: SourceSpan): SelectorCapture | SelectorCaptureProblem {
  const selector = children.find(isSelectorListChild);
  const rest = writtenTokenBetween(children);
  const branches = selector?.selectors.map(selectorBranchCanonical);
  const list = branches?.join(', ');
  if (selector?.selectors.some(selectorBranchHasInterp)) {
    const item = interpolatedItemIn(selector);
    return {
      start: item === undefined ? span.start : sourceStartOf(item),
      end: item === undefined ? span.end : sourceEndOf(item),
      written: undefined
    };
  }
  if (branches !== undefined && rest === undefined) {
    return selectorCapture(branches, selector!.selectors.map(selectorBranchComponents), `selector(${list})`);
  }
  const open = children[0];
  const opener = isToken(open) ? open.value : 'selector(';
  if (rest === undefined) {
    return { start: span.start, end: span.end, written: `${opener})` };
  }
  const text = rest.value.trimEnd();
  const start = isSpannedToken(rest) ? rest.span.start : span.start;
  const lead = list === undefined ? '' : `${list}${text.startsWith(',') ? '' : ' '}`;
  return { start, end: start + text.length, written: `${opener}${lead}${text})` };
}

/**
 * A reduction that recovers from a problem builds a value and reports the
 * problem, but a reduction can run inside an attempt the parser later
 * abandons, and a report is not rolled back with it. So a report names the
 * value it was built for (`recoveredValue`), and after the run only the
 * reports whose value is in the accepted tree are kept.
 */
export function recoveredInTree<E extends object>(root: object, errors: readonly E[]): readonly E[] {
  if (!errors.some(error => 'recoveredValue' in error)) {
    return errors;
  }
  const seen = new Set<object>();
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const item = stack.pop();
    if (typeof item !== 'object' || item === null || seen.has(item)) {
      continue;
    }
    seen.add(item);
    for (const value of Object.values(item)) {
      if (typeof value === 'object' && value !== null) {
        stack.push(value);
      }
    }
  }
  return errors.filter(error => !('recoveredValue' in error) || (typeof error.recoveredValue === 'object' && error.recoveredValue !== null && seen.has(error.recoveredValue)));
}

/** One report per item, ordered by where it is written: a reducer may run more than once. */
export function inSourceOrder<E extends { readonly offset: number; readonly endOffset: number; readonly message: string }>(diagnostics: readonly E[]): readonly E[] {
  if (diagnostics.length < 2) {
    return diagnostics;
  }
  const byItem = new Map<string, E>();
  for (const error of diagnostics) {
    byItem.set(`${error.offset}:${error.endOffset}:${error.message}`, error);
  }
  return [...byItem.values()].sort((a, b) => a.offset - b.offset);
}

/**
 * A problem the grammar recovered from (P45), kept on the run's
 * `state.diagnostics`, the sink the CSS, SCSS and `.jess` parses give their
 * reducers. A raw-grammar run keeps none, and a reducer can run in an attempt
 * the parser abandons (`div:hover & { … }` is tried as a declaration first), so
 * without a sink the report is dropped, never thrown.
 */
export function reportRecovered<E extends object>(error: E, state: unknown): void {
  const sink: unknown = typeof state === 'object' && state !== null && 'diagnostics' in state ? state.diagnostics : null;
  if (Array.isArray(sink)) {
    sink.push(error);
  }
}

/** The parse input a run carries on its state, or `undefined` in a raw-grammar run. */
export function sourceFromState(state: unknown): string | undefined {
  return typeof state === 'object'
    && state !== null
    && 'source' in state
    && typeof state.source === 'string'
    ? state.source
    : undefined;
}

/**
 * Whether the parse is reading a CSS `if()` condition, where `media()`,
 * `supports()` and `style()` are CSS tests (css-values-5 §8.3), read with
 * css's query grammar, rather than Sass function calls.
 */
export function isIfTest(state: unknown): boolean {
  return typeof state === 'object' && state !== null && 'ifTest' in state && state.ifTest === true;
}

/** The parse state inside an `if()` call: its conditions are read as CSS `if()` conditions. */
export function enterIfTest(state: unknown): object {
  return typeof state === 'object' && state !== null ? { ...state, ifTest: true } : { ifTest: true };
}

/** The parse state of a value inside an `if()` call that is not a condition: the state it had outside, unchanged when it was not set. */
export function leaveIfTest(state: unknown): unknown {
  return isIfTest(state) && typeof state === 'object' && state !== null ? { ...state, ifTest: false } : state;
}

/*
 * The first `:is()` / `:where()` item in a list that reads an interpolation,
 * found through the pseudos that hold it; `undefined` when it has no span.
 */
function interpolatedItemIn(list: SelectorList): SelectorBranch | undefined {
  for (const branch of list.selectors) {
    if (!selectorBranchHasInterp(branch)) {
      continue;
    }
    const terms = branch.type === 'ComplexSelector' || branch.type === 'RelativeSelector' ? branch.value : [branch];
    for (const term of terms) {
      const tokens = typeof term === 'string' ? [] : term.type === 'CompoundSelector' ? term.value : [term];
      for (const token of tokens) {
        if (token.type === 'PseudoSelector' && token.args !== null && pseudoHasInterp(token)) {
          return interpolatedItemIn(token.args) ?? (sourceStartOf(branch) === NO_SPAN ? undefined : branch);
        }
      }
    }
    if (sourceStartOf(branch) !== NO_SPAN) {
      return branch;
    }
  }
  return undefined;
}
