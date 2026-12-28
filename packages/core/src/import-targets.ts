import type { StyleImport, Stylesheet } from './ast/nodes.js';
import type { AtRuleBlock, AtRuleStatement } from './ast/at-rule.js';

/**
 * What the output writes ahead of every rule: an `@import` the parser read as CSS, or a
 * `@layer a, b;` before one; an import nothing loaded; or the `@layer` block of an import,
 * whose name is written there.
 */
export type CssImport = AtRuleStatement | StyleImport | AtRuleBlock;

/**
 * What each import a render evaluated resolved to: import → resolved path → the
 * document it loaded, or `null` when it stays a CSS `@import` as written; and
 * which imports a document's `processImports: false` policy skipped; and which
 * root CSS `@import` statements the output prelude took (ledger N9). Set as
 * `Context.importTargets` before a render; a converter reads it to point a
 * converted import at what the import resolved to in its own importer's context.
 */
export class ImportTargets extends Map<StyleImport, Map<string, Stylesheet | null>> {
  readonly skipped = new Set<StyleImport>();

  /** A CSS `@import`, or the block of a layer it named, the output prelude took: `true` written there, `false` dropped as a duplicate. */
  readonly hoisted = new Map<CssImport, boolean>();

  /** Whether one of them was written ahead of output that came before it. */
  moved = false;

  skip(node: StyleImport): void {
    this.skipped.add(node);
  }

  record(node: StyleImport, target: string, document: Stylesheet | null): void {
    let resolved = this.get(node);
    if (resolved === undefined) {
      this.set(node, resolved = new Map());
    }
    resolved.set(target, document);
  }

  /** Records a CSS `@import` the prelude took, at its first placement, `chunks` the output so far; whether it was dropped (`slot` is `undefined`). */
  hoist(node: CssImport, slot: number | undefined, chunks: readonly string[]): boolean {
    this.moved ||= slot !== undefined && chunks.slice(slot).some(chunk => chunk !== '');
    if (!this.hoisted.has(node)) {
      this.hoisted.set(node, slot !== undefined);
    }
    return slot === undefined;
  }
}
