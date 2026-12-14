/**
 * [O9] A parentless `&` at a ROOT context (no enclosing selector), for both
 * selector writers (`serialize.ts` `rootStrings`, `rootStringsNested`).
 */
import type { Context } from '../context.js';
import { ERR, toDiagnostic } from '../error/diagnostics.js';
import { callSiteLocation } from './call-site-location.js';
import { selectorTermHasAmpersand, type SelectorBranch, type SimpleToken } from './nodes.js';
import { NO_SPAN, sourceEndOf, sourceStartOf } from './provenance.js';

/** A root branch that stands for no selector to the rules nested in it: a lone parentless `&`, or nothing. */
export const transparentRoot = (branch: string): boolean => branch === '' || branch === '&';

/** A root branch left starting with a combinator once its parentless `&`s are gone (`& + &` → `+`, `& > .x` → `> .x`). */
const LEADING_COMBINATOR = /^(?:[>+~]|\|\|)/;

/**
 * The text a ROOT branch `value` of `c` writes once its parentless `&`s are
 * removed. A lone `&` writes `lone`, silently: the flat writer's empty
 * transparent group, the nested writer's verbatim `&` (owner 2026-12-14: "just
 * plain & {} in .less is not an error nor diagnostic error"). Otherwise the `&`s
 * are dropped (`& .x` → `.x`, `.x & .z &` → `.x .z`); a dialect that diagnoses it
 * (`diagnosesParentlessAmpersand`, Less) warns at each `&`, and when what is left
 * starts with a combinator (`& + &`, `& > .x`) reports an error instead and writes
 * the branch as written, never a root leading combinator (owner 2026-12-14: "make
 * it a diagnostics error at least"; a leading combinator other than `& + &`'s:
 * orchestrator ruling 2026-12-14).
 */
export function parentlessBranch(
  c: SelectorBranch,
  value: string,
  lone: string,
  s: { readonly context: Context | undefined; readonly locating?: Context | undefined }
): string {
  let stripped = '';
  for (const part of value.split('&')) {
    /* The space on each side of a dropped `&` is one separator, not two. */
    stripped += stripped === '' || /\s$/.test(stripped) ? part.trimStart() : part;
  }
  stripped = stripped.trim();
  if (stripped === '') {
    return lone;
  }
  const context = s.context;
  if (context === undefined || context.documentContext?.plugin?.diagnosesParentlessAmpersand !== true) {
    return stripped;
  }
  const sites = ampersandSites(c, context);
  if (!LEADING_COMBINATOR.test(stripped)) {
    for (const site of sites) {
      context.warnAtNode('selector/parentless-ampersand', 'eval', site, { selector: value });
    }
    return stripped;
  }
  const node = sites[0]!;
  const error = ERR.parentlessAmpersandCombinators({ node, ...callSiteLocation(node, s), meta: { selector: value } });

  /* `breakOnError: false` collects it once per site and keeps writing (P45); otherwise the compile stops here (P47). */
  if (context.opts.breakOnError !== false) {
    throw error;
  }
  if (!context.errors.some(seen => seen.code === error.code && seen.line === error.line && seen.column === error.column && seen.filePath === error.filePath)) {
    context.errors.push(toDiagnostic(error));
  }
  return value;
}

/**
 * Where a diagnostic about the parentless `&`s of `c` points: each `&` as a
 * one-character span, read from the source the branch's span covers, since a
 * selector token carries no span of its own. `c` itself when the source shows a
 * different number of `&`s than the branch holds (an interpolation wrote one).
 */
function ampersandSites(c: SelectorBranch, context: Context): object[] {
  const start = sourceStartOf(c);
  const end = sourceEndOf(c);
  const source = context.sourceContext?.file?.source;
  if (source === undefined || start === NO_SPAN || end < start) {
    return [c];
  }
  const sites: object[] = [];
  for (let at = source.indexOf('&', start); at !== -1 && at < end; at = source.indexOf('&', at + 1)) {
    sites.push({ _s: at, _e: at + 1 });
  }
  return sites.length > 0 && sites.length === branchAmpersands(c, []).length ? sites : [c];
}

/** The tokens of `c` that hold a `&`, in source order, a structured pseudo's arguments included. */
function branchAmpersands(c: SelectorBranch, out: SimpleToken[]): SimpleToken[] {
  const terms = c.type === 'ComplexSelector' || c.type === 'RelativeSelector' ? c.value : [c];
  for (const term of terms) {
    if (typeof term === 'string') {
      continue;
    }
    for (const sim of term.type === 'CompoundSelector' ? term.value : [term]) {
      if (sim.type === 'PseudoSelector' && sim.args !== null) {
        for (const branch of sim.args.selectors) {
          branchAmpersands(branch, out);
        }
      } else if (selectorTermHasAmpersand(sim)) {
        out.push(sim);
      }
    }
  }
  return out;
}
