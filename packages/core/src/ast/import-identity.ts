/** Whether two imports are the same: a CSS `@import` by its text, a composed module by its configuration. */

import type { AtRuleStatement } from './at-rule.js';
import { isStaticQuoted, type Any, type Quoted, type StyleImportConfig, type Url } from './nodes.js';

/**
 * Fallback for a document whose import planner was not admitted: emit its direct
 * CSS terminals before ordinary rules and retain only the first identical
 * occurrence. When compile-time imports exist, the planner carries the same rule
 * across their loaded documents without changing lexical Less execution.
 */
export function cssImportKey(node: AtRuleStatement, target: Quoted | Url): string | null {
  /*
   * Only a dialect that TYPES its CSS-terminal import prelude participates. A
   * grammar that flattens the whole prelude to opaque bytes (plain CSS, jess)
   * keeps its authored statement order, and nothing here re-derives a target
   * from those bytes.
   */
  const prelude = node.prelude!;
  let tail = '';
  if (prelude.type === 'Sequence') {
    for (let index = 1; index < prelude.parts.length; index++) {
      if (prelude.parts[index]!.type !== 'Any') {
        return null;
      }
    }
    for (let index = 1; index < prelude.parts.length; index++) {
      /* The complete preceding pass proves every tail member is `Any`. */
      // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
      const part = prelude.parts[index]! as Any;
      if (index > 1) {
        tail += ' ';
      }
      tail += part.raw;
    }
  }

  /*
   * A media/layer tail is NOT what makes an import CSS terminal — only the
   * parser-owned `AtRuleStatement` classification is. A compile-time import
   * never reaches this statement node, so re-reading the target suffix here
   * would duplicate and weaken that grammar decision.
   */
  let emittedTarget: string;
  if (target.type === 'Quoted') {
    emittedTarget = target.raw;
  } else if (isStaticQuoted(target.value) || target.value.type === 'Any') {
    emittedTarget = `url(${target.value.raw})`;
  } else {
    return null;
  }
  return `${node.name}\u0000${emittedTarget}\u0000${tail}`;
}

/**
 * Structural equality that ignores span slots (`_s`/`_e` and other `_`-prefixed
 * provenance), so two textually-identical config blocks authored at different
 * source positions compare equal. Used to tell an idempotent re-`set` from a
 * CONFLICTING reconfiguration (spec R6 Part E §E.4/E-d).
 */
function structurallyEqualIgnoringSpans(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
    return false;
  }
  const aArray = Array.isArray(a);
  const bArray = Array.isArray(b);
  if (aArray || bArray) {
    if (!aArray || !bArray || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (!structurallyEqualIgnoringSpans(a[i], b[i])) {
        return false;
      }
    }
    return true;
  }
  const aEntries = Object.entries(a).filter(([key]) => !key.startsWith('_'));
  const bEntries = Object.entries(b).filter(([key]) => !key.startsWith('_'));
  if (aEntries.length !== bEntries.length) {
    return false;
  }
  const bByKey = new Map(bEntries);
  return aEntries.every(([key, value]) => bByKey.has(key) && structurallyEqualIgnoringSpans(value, bByKey.get(key)));
}

/**
 * Two configurations conflict unless they set the same names to the same values;
 * the `with`/`set` spelling is not part of that identity (a `with` that merely
 * restates a recorded `set` is not a reconfiguration).
 */
export function sameModuleConfig(a: StyleImportConfig, b: StyleImportConfig): boolean {
  return structurallyEqualIgnoringSpans(a.bindings, b.bindings);
}

/** Whether two copies of a module are configured alike: the same names, each with an equal value, read in the same frame and module when it has one. */
export function sameModuleValues(a: readonly ModuleValue[], b: readonly ModuleValue[]): boolean {
  return a.length === b.length && a.every(({ name, value, frame, module }, index) =>
    name === b[index]!.name && frame === b[index]!.frame && module === b[index]!.module && structurallyEqualIgnoringSpans(value, b[index]!.value));
}

interface ModuleValue {
  readonly name: string;
  readonly value: unknown;
  readonly frame: object | null;
  readonly module: object | undefined;
}

/** Records that `frame` has the names of the sheet `key`; false when it, or a frame it reads through, had them. */
export function holdsNames<F extends { readonly parent: F | null }>(sheets: Map<string, Set<F>>, key: string, frame: F): boolean {
  const holders = sheets.get(key) ?? new Set();
  sheets.set(key, holders);
  for (let at: F | null = frame; at !== null; at = at.parent) {
    if (holders.has(at)) {
      return false;
    }
  }
  holders.add(frame);
  return true;
}
