/**
 * [O9] A parentless `&` at a ROOT context (no enclosing selector), for both
 * selector writers (`serialize.ts` `rootStrings`, `rootStringsNested`). Every
 * decision is made on the branch's terms, never on its resolved text: an escaped
 * `\&` or a `&` inside a string or attribute value is not a parent reference.
 */
import type { Context } from '../context.js';
import { ERR } from '../error/diagnostics.js';
import { callSiteLocation } from './call-site-location.js';
import type { Combinator } from './node.js';
import {
  interpolatedSimpleSelector,
  interpolation,
  pseudoSelector,
  selectorBranchCanonical,
  selectorBranchHasAmpersand,
  selectorBranchOf,
  selectorTermHasAmpersand,
  selectorTermOf,
  selist,
  simpleSelector,
  type InterpPart,
  type SelectorBranch,
  type SelectorList,
  type SelectorTerm,
  type SimpleToken,
  type Statement
} from './nodes.js';
import { commentEnd, isQuote, stringEnd } from './css-syntax.js';
import { NO_SPAN, sourceEndOf, sourceStartOf } from './provenance.js';

/** A branch that is exactly one `&`: the Less private-scope idiom `& { … }`, the only lone `&` (`&&`, `& &` are not). */
export const isLoneAmpersand = (c: SelectorBranch): boolean => c.type === 'SimpleSelector' && c.text === '&' && c.interp === null;

/** A rule whose whole selector is one lone `&`: at the root it stands for no selector to the rules in it. */
export const isLoneAmpersandList = (list: SelectorList): boolean => list.selectors.length === 1 && isLoneAmpersand(list.selectors[0]!);

/**
 * Whether the sheet being written is in a dialect where a root `& { … }` only scopes
 * names (Less: "that's the documented way in .less to scope vars", owner 2026-12-14).
 * Elsewhere it is CSS's `:scope`, and nested output keeps it around its rules.
 */
export const rootAmpersandScopes = (s: { readonly context: Context | undefined }): boolean =>
  s.context?.documentContext?.plugin?.diagnosesParentlessAmpersand === true;

/**
 * [atrule-nested] Directive at-rules that BUBBLE out of a ruleset to the same
 * level WITHOUT taking a selector context (their declarations / keyframe
 * selectors stay bare). Distinct from the conditional-group family
 * (`BUBBLEABLE_ATRULES`) which projects the enclosing selector inside. Nested
 * output writes them outside the rule too (`expandAtRuleBlock`): a style rule may
 * hold only at-rules whose body holds style rules (css-nesting-1 §3.3), and a browser
 * drops any other, so `.a { @keyframes k { … } }` would define no `k`.
 */
export const DIRECTIVE_ATRULES: ReadonlySet<string> = new Set([
  '@font-face',
  '@keyframes',
  '@-webkit-keyframes',
  '@-moz-keyframes',
  '@-ms-keyframes',
  '@-o-keyframes',
  '@page',
  '@viewport',
  '@-ms-viewport',
  '@counter-style',
  '@property',
  '@font-feature-values',
  '@font-palette-values',
  '@color-profile',
  '@position-try',
  '@view-transition',
  '@host',
  '@-x-document',
  '@namespace'
]);

/**
 * Whether a body writes only rules, at-rules and imports, and nothing of its own: no
 * declaration, and no call or control block, which may write one.
 */
export function placesOnlyRules(rules: readonly Statement[]): boolean {
  return rules.every(node => node.type === 'Ruleset' || node.type === 'Comment' || node.type === 'StyleImport' || node.type === 'VariableDeclaration'
    || node.type === 'MixinDefinition' || (node.type === 'AtRuleBlock' && (DIRECTIVE_ATRULES.has(node.name.toLowerCase()) || placesOnlyRules(node.rules))));
}

const writesNothing = (branch: string): boolean => branch === '';
const writesNothingOrAmpersand = (branch: string): boolean => branch === '' || branch === '&';

/**
 * Which root branches `list` wrote stand for no selector to the rules nested in
 * it: one an interpolation left empty, and the `&` a lone `&` branch writes. A `&`
 * an interpolation wrote is not a lone `&` branch, and stays a selector.
 */
export const transparentRoot = (list: SelectorList): (branch: string) => boolean =>
  list.selectors.some(isLoneAmpersand) ? writesNothingOrAmpersand : writesNothing;

/** What is left of a branch once its `&`s are gone, when that is no selector. */
interface Leftover {
  readonly left: string;
  readonly result: string;
}

const NO_SELECTOR: Leftover = { left: 'no selector', result: 'is empty' };
const LEADING: Leftover = { left: 'a leading combinator', result: 'starts with a combinator' };
const TRAILING: Leftover = { left: 'a trailing combinator', result: 'ends with a combinator' };
const DOUBLED: Leftover = { left: 'two combinators in a row', result: 'has two combinators in a row' };

/**
 * The branch a ROOT branch `c` writes. A lone `&` is `c`, silently (owner
 * 2026-12-14: "just plain & {} in .less is not an error nor diagnostic error").
 * Otherwise its `&` terms are dropped (`& .x` → `.x`, `.x & .z &` → `.x .z`), and
 * a dialect that diagnoses it (`diagnosesParentlessAmpersand`, Less) warns at each
 * `&`. When what is left is no selector (`&&`, `& &`) or has a combinator with
 * nothing on one side (`& + &`, `& > .x`), the dialect reports an error instead and
 * the branch is written as written, never as a root leading combinator (owner
 * 2026-12-14: "make it a diagnostics error at least"; orchestrator rulings
 * 2026-12-14). A dialect that does not diagnose writes the dropped form.
 */
export function parentlessBranch(
  c: SelectorBranch,
  s: { readonly context: Context | undefined; readonly locating?: Context | undefined }
): SelectorBranch {
  if (isLoneAmpersand(c)) {
    return c;
  }
  const found = { count: 0 };
  const dropped = withoutAmpersands(c, found);
  const context = s.context;
  if (context === undefined || !rootAmpersandScopes(s)) {
    return 'type' in dropped ? dropped : c;
  }
  const sites = ampersandSites(c, found.count, context);
  const source = context.sourceContext?.file?.source;
  const selector = sites[0] !== c && source !== undefined ? source.slice(sourceStartOf(c), sourceEndOf(c)) : selectorBranchCanonical(c);
  if ('type' in dropped) {
    for (const site of sites) {
      context.warnAtNode('selector/parentless-ampersand', 'eval', site, { selector });
    }
    return dropped;
  }
  const node = sites[0]!;
  const error = ERR.parentlessAmpersandCombinators({ node, ...callSiteLocation(node, s), meta: { selector, ...dropped } });

  /* `breakOnError: false` collects it once per site and keeps writing (P45); otherwise the compile stops here (P47). */
  if (context.opts.breakOnError !== false) {
    throw error;
  }
  context.recordError(error);
  return c;
}

/**
 * `c` with its `&` terms dropped, the remaining terms joined by the strongest
 * combinator between them (a descendant space yields to any other), or what is
 * wrong with what is left. `found.count` counts the `&`s dropped.
 */
function withoutAmpersands(c: SelectorBranch, found: { count: number }): SelectorBranch | Leftover {
  const items = c.type === 'ComplexSelector' || c.type === 'RelativeSelector' ? c.value : [c];
  const kept: Array<{ combinator?: Combinator; term: SelectorTerm }> = [];
  let pending: Combinator | null = null;
  for (const item of items) {
    if (typeof item === 'string') {
      if (item !== ' ' && pending !== null && pending !== ' ') {
        return DOUBLED;
      }
      pending = item === ' ' ? pending ?? ' ' : item;
      continue;
    }
    const term = selectorTermHasAmpersand(item) ? termWithout(item, found) : item;
    if (term === null) {
      continue;
    }
    if (kept.length === 0 && pending !== null && pending !== ' ') {
      return LEADING;
    }
    kept.push(kept.length === 0 ? { term } : { combinator: pending ?? ' ', term });
    pending = null;
  }
  const [first, ...rest] = kept;
  if (first === undefined) {
    return pending !== null && pending !== ' ' ? LEADING : NO_SELECTOR;
  }
  return pending !== null && pending !== ' ' ? TRAILING : selectorBranchOf([first, ...rest]);
}

/** A term without its `&`s, or null when nothing else is in it (`&`, `&&`). */
function termWithout(term: SelectorTerm, found: { count: number }): SelectorTerm | null {
  if (term.type !== 'CompoundSelector') {
    return simpleWithout(term, found);
  }
  const kept: SimpleToken[] = [];
  for (const sim of term.value) {
    const next = selectorTermHasAmpersand(sim) ? simpleWithout(sim, found) : sim;
    if (next !== null) {
      kept.push(next);
    }
  }
  const [first, ...rest] = kept;
  return first === undefined ? null : selectorTermOf([first, ...rest]);
}

/**
 * A simple token without its leading `&`s (`&-foo` → `-foo`), or null when it was
 * only `&`. A structured pseudo keeps each argument branch with its `&`s dropped,
 * leaving out one that is then no selector (`:not(&)` → `:not()`, ledger OPEN).
 */
function simpleWithout(sim: SimpleToken, found: { count: number }): SimpleToken | null {
  if (sim.type === 'PseudoSelector') {
    if (sim.args === null) {
      return sim;
    }
    const branches: SelectorBranch[] = [];
    for (const branch of sim.args.selectors) {
      const next = selectorBranchHasAmpersand(branch) ? withoutAmpersands(branch, found) : branch;
      if ('type' in next) {
        branches.push(next);
      }
    }
    return pseudoSelector(sim.name, selist(...branches), null, sim.interp, sim.arg);
  }
  if (sim.text !== null) {
    const text = withoutLeadingAmpersand(sim.text, found);
    return text === '' ? null : simpleSelector(text);
  }
  if (sim.interp === null) {
    return sim;
  }
  const parts: InterpPart[] = [];
  for (const part of sim.interp.parts) {
    const lit = 'lit' in part ? withoutLeadingAmpersand(part.lit, found) : null;
    if (lit === null) {
      parts.push(part);
    } else if (lit !== '') {
      parts.push({ lit });
    }
  }
  return parts.length === 0 ? null : interpolatedSimpleSelector(interpolation(parts));
}

/**
 * A token's text without its leading `&`. A parsed token holds at most one (`&&-foo`
 * is the two tokens `&`, `&-foo`), so one test and one slice. `.trimStart()` only
 * matters for a hand-built opaque token (`sel('& .x')`), as a parsed token holds no space.
 */
function withoutLeadingAmpersand(text: string, found: { count: number }): string {
  if (text.charCodeAt(0) !== 0x26 /* & */) {
    return text;
  }
  found.count++;
  return text.slice(1).trimStart();
}

/**
 * Where a diagnostic about the `count` parentless `&`s of `c` points: each `&` as
 * a one-character span, found in the source the branch's span covers, since a
 * selector token carries no span of its own. An escaped `\&` and a `&` inside a
 * comment, a string or an attribute selector are not parent references and are
 * skipped. `c` itself when the source shows a different number of `&`s (one an
 * interpolation wrote, or a branch read from another sheet).
 */
// TODO(O9): delete this scan when the parser gives selector `&` terms a span, and `withoutLeadingAmpersand` when it gives a `&` term and its name suffix (`&-foo`) as separate parts (both hot-path named exceptions).
function ampersandSites(c: SelectorBranch, count: number, context: Context): object[] {
  const start = sourceStartOf(c);
  const end = sourceEndOf(c);
  const source = context.sourceContext?.file?.source;
  if (source === undefined || start === NO_SPAN || end < start) {
    return [c];
  }
  const sites: object[] = [];
  for (let at = start; at < end; at++) {
    const char = source[at];
    if (char === '\\') {
      at++;
    } else if (isQuote(char)) {
      at = stringEnd(source, at);
    } else if (char === '[') {
      at = attributeEnd(source, at);
    } else if (char === '/' && source[at + 1] === '*') {
      at = commentEnd(source, at);
    } else if (char === '&') {
      sites.push({ _s: at, _e: at + 1 });
    }
  }
  return sites.length > 0 && sites.length === count ? sites : [c];
}

/** The index of the `]` that closes the attribute selector opening at `open`, skipping escapes and strings. */
function attributeEnd(source: string, open: number): number {
  let at = open + 1;
  while (at < source.length && source[at] !== ']') {
    at = source[at] === '\\' ? at + 2 : isQuote(source[at]) ? stringEnd(source, at) + 1 : at + 1;
  }
  return at;
}
