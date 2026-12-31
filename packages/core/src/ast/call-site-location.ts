import type { Context } from '../context.js';
import { INJECTED_TEXT_NOTE, fileAt, lineColAt } from '../error/code-frame.js';
import type { TreeContextLike } from '../error/jess-error.js';
import type { Operation } from './nodes.js';
import { sourceSpanOf } from './provenance.js';
import type { Dimension } from './value-eval.js';

type SiteLocation = { ctx: TreeContextLike; line?: number; column?: number; note?: string };

/**
 * Source position of a node, for a diagnostic that points at it. The diagnostic
 * keeps the file object, which says where the authored file sits in the parsed
 * text, so its code frame counts lines as `lineColAt` does (ledger O16). A node
 * in text the host injected around the file is counted in the prepared text and
 * says so ({@link fileAt}).
 */
function locationIn(authored: TreeContextLike['file'], node: object): SiteLocation {
  const source = authored?.source;
  const span = source === undefined ? undefined : sourceSpanOf(node);
  if (source === undefined || span === undefined) {
    return { ctx: { file: authored } };
  }
  const file = fileAt(authored!, source, span.start);
  const location = lineColAt(source, span.start, file);
  return file === authored
    ? { ctx: { file }, line: location.line, column: location.column }
    : { ctx: { file }, line: location.line, column: location.column, note: INJECTED_TEXT_NOTE };
}

/**
 * Where an error points. A span means something only in the file that wrote it,
 * and the document a lane is in need not be that file: a function's `@return` is
 * read on its caller's lane, and a scratch session has no `context` at all. So the
 * file comes from the node ({@link Context.fileOfNode}). A node no document holds,
 * because evaluation built it, is read in the lane's document, and on a scratch
 * session in none.
 */
export function callSiteLocation(node: object, s: { readonly context: Context | undefined; readonly locating?: Context | undefined }): SiteLocation {
  return locationIn((s.context ?? s.locating)?.fileOfNode(node) ?? s.context?.sourceContext?.file, node);
}

/**
 * Where a warning points: the node's span in the lane's document. A compile that
 * warns goes on, so a warning doesn't pay for {@link callSiteLocation}'s walk of
 * each document. It can name the lane's file for a value read from another one.
 */
export function laneSiteLocation(node: object, s: { readonly context: Context | undefined }): SiteLocation {
  return locationIn(s.context?.sourceContext?.file, node);
}

/**
 * How to give `value`, whose unit CSS does not have, one it has. Where that is to
 * drop the unit of the number on the right of the `*` or `/` at `site`, the fix
 * says the math written that way.
 */
export function unitFix(value: Dimension, site: object | Operation, s: { readonly context: Context | undefined }): string {
  const over = value.numerator?.length ?? 0, under = value.denominator?.length ?? 0;
  const which = over === 2 && under === 0 ? 'one unit' : over < 2 && under === 1 ? 'the second unit' : 'all but one unit';
  if (which === 'all but one unit' || !('type' in site) || site.type !== 'Operation' || site.operator !== (under === 0 ? '*' : '/')) {
    return `Remove ${which}.`;
  }
  const { right } = site;

  /* The number whose unit goes has to be one that is left over: `(8px / 2em) / 3px` still divides by `em` without its `px`. */
  const extra = (under === 0 ? value.numerator : value.denominator) ?? [];
  const source = s.context?.sourceContext?.file?.source;
  const span = sourceSpanOf(site);
  const written = source === undefined || span === undefined ? undefined : source.slice(span.start, span.end);
  return written === undefined || right.type !== 'Dimension' || !extra.includes(right.unit) || !written.endsWith(right.raw)
    ? `Remove ${which}.`
    : `Remove ${which}: \`${written.slice(0, -right.unit.length)}\`.`;
}
