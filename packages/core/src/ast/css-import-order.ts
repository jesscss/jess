/** Which CSS `@import`s a document writes before everything else, and in what order. */

import { mapMaybe, type MaybePromise } from '@jesscss/awaitable-pipe';
import type { CssImport } from '../import-targets.js';
import { isCharset, type AtRuleBlock, type AtRuleStatement } from './at-rule.js';
import { cssImportKey } from './import-identity.js';
import { importOptionWords, isStaticQuoted, type Quoted, type Statement, type StyleImport, type Url } from './nodes.js';
import { wrappedImport } from './provenance.js';

/**
 * A CSS import target is parser-classified syntax, not an opaque prelude.
 * Return the typed direct quote or `url(...)` without inspecting target bytes;
 * their distinct transformation policies remain owned by typed evaluation.
 */
export function cssImportTarget(node: AtRuleStatement): Quoted | Url | null {
  const target = importedName(node);
  return target?.type === 'Url' || (target !== null && isStaticQuoted(target)) ? target : null;
}

/** What a CSS `@import` names, a string a variable is part of (`"@{cdn}/x.css"`) included. */
function importedName(node: AtRuleStatement): Quoted | Url | null {
  if ((node.name !== '@import'
    && (node.name.length !== 7
      || node.name.charCodeAt(0) !== 64
      || (node.name.charCodeAt(1) | 32) !== 105
      || (node.name.charCodeAt(2) | 32) !== 109
      || (node.name.charCodeAt(3) | 32) !== 112
      || (node.name.charCodeAt(4) | 32) !== 111
      || (node.name.charCodeAt(5) | 32) !== 114
      || (node.name.charCodeAt(6) | 32) !== 116))
    || node.prelude === null) {
    return null;
  }
  const target = node.prelude.type === 'Sequence' ? node.prelude.parts[0] : node.prelude;
  return target?.type === 'Quoted' || target?.type === 'Url' ? target : null;
}

/** Statements that print nothing, or whose own output is looked at apart. */
const KEEPS_LEAD: ReadonlySet<Statement['type']> = new Set(['VariableDeclaration', 'VariableExpose', 'MixinDefinition', 'Comment', 'Plugin', 'ModuleImport']);

/** CSS imports in document order, in groups: an import resolved late fills the group its place holds. */
export type CssImportPlan = CssImport[][];

/** The `@layer` block a Less import's `layer(name)` stands for, in the blocks `node` starts; null when it names none. */
export function importedLayer(node: AtRuleBlock): AtRuleBlock | null {
  let at: Statement = node;
  if (wrappedImport(node) !== null) {
    for (; at.type === 'AtRuleBlock'; at = at.rules[0]!) {
      if (at.name === '@layer') {
        return at.prelude === null ? null : at;
      }
    }
  }
  return null;
}

/**
 * The CSS `@import`s of a document and of the sheets it imports, which CSS reads only
 * ahead of every rule (ledger N9). A `@layer a, b;` that nothing printed stands before
 * goes with the next import, since it sets the order of the layers that import names; so
 * does the name of a layer an import loads a sheet into, since layers rank by where each
 * is first named and the import is written ahead of that sheet (css-cascade-5 §6.4.3).
 */
export class CssImportOrder {
  readonly plan: CssImportPlan = [];

  /** Each import with the chunks reserved for it; a dropped duplicate has none. */
  readonly slots = new Map<CssImport, number[]>();
  readonly #layers: CssImport[] = [];
  readonly #named = new Set<string>();
  #leads = true;

  /** Reads the next statement of a sheet; `keys` holds the imports that sheet has had. */
  read(st: Statement, plan: CssImportPlan, keys: string[]): void {
    if (st.type === 'AtRuleStatement') {
      if (importedName(st) !== null) {
        const target = cssImportTarget(st);
        const key = target && cssImportKey(st, target);
        const duplicate = key !== null && keys.includes(key);
        if (key !== null && !duplicate) {
          keys.push(key);
        }
        this.take(st, duplicate ? null : plan);
      } else if (st.name.toLowerCase() === '@layer') {
        if (this.#leads) {
          this.#layers.push(st);
        }
      } else if (!isCharset(st)) {
        this.#leads = false;
      }
    } else if (st.type === 'StyleImport' ? importOptionWords(st.options).some(word => word.toLowerCase() === 'inline') : !KEEPS_LEAD.has(st.type) && wrappedImport(st) === null) {
      this.#leads = false;
    }
  }

  /** An import the Less grammar wrapped in `block`: one whose request loaded nothing stays a CSS import. */
  takeWrapped(block: AtRuleBlock, node: StyleImport, plan: CssImportPlan, request: { readonly loaded: unknown } | undefined): void {
    if (request !== undefined && request.loaded === undefined) {
      this.take(node, plan);
      return;
    }
    this.#leads = false;
    const layer = importedLayer(block);
    const name = layer?.prelude?.type === 'Any' ? layer.prelude.value : null;
    if (layer === null || (name !== null && this.#named.has(name)) || importOptionWords(node.options).some(word => word.toLowerCase() === 'reference')) {
      return;
    }
    if (name !== null) {
      this.#named.add(name);
    }
    this.#layers.push(layer);
  }

  /** Gives `node` the next place in `plan`, after the layers it needs named first; none with a null plan, which writes it where it stands or not at all. */
  take(node: CssImport, plan: CssImportPlan | null): void {
    if (plan !== null) {
      for (const layer of this.#layers.splice(0)) {
        this.take(layer, plan);
      }
      plan.push([node]);
    }
    this.slots.set(node, this.slots.get(node) ?? []);
  }
}

/**
 * The postlude of a CSS `@import` from the blocks that stand for it, whose outer
 * one's prelude is `prelude`: `layer(x) supports(a: b) screen`. `written` gives a
 * block's prelude.
 */
export function importPostlude(node: AtRuleBlock, prelude: string, written: (node: AtRuleBlock) => MaybePromise<string>): MaybePromise<string> {
  const name = node.name.slice(1).toLowerCase();
  const own = name === 'layer' && prelude !== '' ? `layer(${prelude})` : name === 'media' ? prelude : name + prelude;
  const inner = node.rules[0]!;
  return inner.type !== 'AtRuleBlock'
    ? own
    : mapMaybe(written(inner), rest => mapMaybe(importPostlude(inner, rest, written), before => `${before} ${own}`));
}
