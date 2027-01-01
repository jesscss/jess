/**
 * The reduction of `.jess`'s `@-expose` statement (ledger A20). Like
 * `grammar-helpers.ts`, an importable module, so the grammar's reducer carries
 * it by import.
 */
import type { FieldMap, Span } from 'parseman';
import { ExposeDeclarationError, MalformedExposeError, type ExposeSpelling } from '@jesscss/core/diagnostics';
import { exposedName, isVarDeclaration, reportRecovered, variableExpose, withSourceSpan, type VariableDeclaration, type VariableExpose } from '@jesscss/core/ast';
import { requireFields, requireString } from './grammar-helpers.js';
import type { JessRecoveredError } from './parse-error.js';

const JESS_EXPOSE: ExposeSpelling = { keyword: '@-expose', sigil: '$' };

/**
 * `@-expose brand, gap;`: the names it publishes, each located. The declaration
 * form (`@-expose $brand: red;`) keeps its declaration, so the rest of the
 * document evaluates; it and any other shape are reported at the statement
 * (P45).
 */
export function exposeFrom(fields: FieldMap | undefined, span: Span, state: unknown): VariableExpose | VariableDeclaration {
  const declaration: unknown = fields?.declaration && requireFields(fields, 'declaration')[0]?.value;
  if (isVarDeclaration(declaration)) {
    reportRecovered<JessRecoveredError>(new ExposeDeclarationError(span.start, span.end, declaration.name, JESS_EXPOSE, declaration), state);
    return declaration;
  }
  const names = fields?.name ? requireFields(fields, 'name').map(name => withSourceSpan(exposedName(requireString(name.value)), name.span)) : [];
  const exposed = withSourceSpan(variableExpose(names, JESS_EXPOSE), span);
  const rest = fields?.rest && requireFields(fields, 'rest')[0]?.span;
  if (!names.length || (rest && rest.end > rest.start) || fields?.block) {
    reportRecovered<JessRecoveredError>(new MalformedExposeError(span.start, span.end, JESS_EXPOSE, exposed), state);
  }
  return exposed;
}
