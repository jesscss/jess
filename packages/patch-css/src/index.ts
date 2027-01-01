/**
 * Sets a stylesheet's exposed variables on the page (ledger A4,
 * docs/architecture/core/spec/R8-browser-runtime.md). The compiled CSS reads
 * each export as `var(--name, …)`; this maps a JavaScript key to its `--name`,
 * checks a value a CSS form reads is in the unit the form takes, and writes the
 * values that changed. `@jesscss/fns/runtime` adds what is computed from them.
 */

import { formatNumber } from './format-number.js';

export { formatNumber, TOLERANCE, trimNumber } from './format-number.js';

/** What a compiled stylesheet's module hands {@link exposedVars}. */
export interface ExposedSpec {
  /** Each exposed variable's name by its JavaScript key: `brandColor` is `brand-color`. */
  readonly keys: Readonly<Record<string, string>>;

  /**
   * By key, the unit of each export CSS math reads, `''` for a number: the only
   * one it takes, since CSS would convert another unit where Less does not
   * (`unit(7em, px)` is 7px in Less, 112px over `var(--a) / 1px * 1px`). A `%`
   * export is `%`.
   */
  readonly units: Readonly<Record<string, string>>;

  /** The keys of `units` that take any unit: only a bare `0`, which CSS adds to no length, is given the declared value's. */
  readonly loose?: readonly string[];

  /** The key of each `%` export, held as its ratio, `50%` as `--a: 0.5`, which every read multiplies back. */
  readonly ratios: readonly string[];
}

/** Values by JavaScript key: the variable's name with dash-case turned to camelCase (`brandColor` for `@brand-color`), as CSS. */
export type ExportValues = Readonly<Record<string, string>>;

/** An element whose inline style takes custom properties. */
export interface StyleTarget {
  readonly style: { getPropertyValue(name: string): string; setProperty(name: string, value: string): void };
}

/** The page's document, in a browser. */
declare const document: { readonly documentElement: StyleTarget; querySelectorAll(selector: string): Iterable<StyleTarget> };

const NUMBER = /^[+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?/i;

/**
 * `n / by` to fifteen significant digits, so `0.1 / 1` is not
 * `0.1000000000000000055`: an exposed percentage's ratio, which the compile and
 * this runtime both compute with it and spell with {@link formatNumber}
 * (`@jesscss/core` re-exports both).
 */
export const ratioOf = (n: number, by: number): number => Number((n / by).toPrecision(15));

/** What the custom property holds for a value given for `key`: the value, checked, or what it stands for. */
export type Hold<S> = (spec: S, key: string, value: string) => string;

/** `value`, a bare `0` in the unit its variable is declared in: `calc(0 + 10px)` is no length. */
export const unitZero = ({ units }: Pick<ExposedSpec, 'units'>, key: string, value: string): string =>
  value.trim() === '0' ? `0${units[key] ?? ''}` : value;

/** {@link unitZero}, after checking the value is in the unit a CSS form reads it in. Throws when it is not. */
export function checkUnit(spec: Pick<ExposedSpec, 'units' | 'loose'>, key: string, value: string): string {
  const held = unitZero(spec, key, value);
  const unit = spec.units[key];
  if (unit !== undefined && spec.loose?.includes(key) !== true) {
    const text = held.trim();
    const number = NUMBER.exec(text)?.[0];
    if (number === undefined || text.slice(number.length).toLowerCase() !== unit.toLowerCase()) {
      throw new TypeError(`\`${key}\` must be ${unit === '' ? 'a number' : `in ${unit}`} here; got \`${value}\`.`);
    }
  }
  return held;
}

/** {@link checkUnit}, then a `%` export's ratio: `50%` is `0.5`. */
export function holdRatio(spec: ExposedSpec, key: string, value: string): string {
  const held = checkUnit(spec, key, value);
  return spec.ratios.includes(key) ? formatNumber(ratioOf(Number.parseFloat(held), 100)) : held;
}

/**
 * The custom property of each export `given`, by `--name`, holding what `hold`
 * makes of its value. Throws for a key the stylesheet does not expose. A
 * stylesheet passes the least `hold` it needs, so a page bundles only that:
 * none when no export has a unit, {@link unitZero} when one has,
 * {@link checkUnit} when a form does, {@link holdRatio} for a `%` export.
 */
export function exposedVars<S extends Pick<ExposedSpec, 'keys'>>(spec: S, given: ExportValues, hold?: Hold<S>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(given)) {
    if (!Object.hasOwn(spec.keys, key)) {
      throw new TypeError(`The stylesheet exposes no \`${key}\`.`);
    }
    out[`--${spec.keys[key]!}`] = hold === undefined ? value : hold(spec, key, value);
  }
  return out;
}

/**
 * `given` by JavaScript key, from Less 4's `less.modifyVars()` names: `@gap-size`
 * and `gap-size` are `gapSize`. A value may be a number. A name the stylesheet does
 * not expose is left as written, for {@link exposedVars} to refuse.
 */
export const byVariable = ({ keys }: Pick<ExposedSpec, 'keys'>, given: Readonly<Record<string, string | number>>): ExportValues =>
  Object.fromEntries(Object.entries(given).map(([name, value]) => {
    const bare = name.replace(/^@/, '');
    return [Object.keys(keys).find(key => keys[key] === bare) ?? name, String(value)];
  }));

/** The custom properties a stylesheet makes of values given for its variables; `target` is what they are set on, none for values only asked for. */
export type Vars = (given: ExportValues, target?: StyleTarget) => Record<string, string>;

/**
 * Each stylesheet on the page with a computed value, by its key: one `--brand`
 * is the whole page's, so a value given to any stylesheet is given to each. It
 * holds what a stylesheet is, never a value, so the requests a server answers
 * share nothing. Undefined until one is shared, so a page with none bundles
 * nothing of it.
 */
let sheets: Record<string, readonly [own: Vars, keys: ExposedSpec['keys']]> | undefined;

/**
 * What `own` makes of `given`, and every other stylesheet on the page of the
 * variables it exposes too. A variable's own property is the same from each, as
 * its declaration decides what it holds; two that declare it otherwise have
 * `own`'s. Throws before anything is written.
 */
export function everySheet(own: Vars, given: ExportValues, target?: StyleTarget): Record<string, string> {
  let out = own(given, target);
  if (sheets) {
    for (const [other, keys] of Object.values(sheets)) {
      if (other !== own) {
        out = { ...other(Object.fromEntries(Object.entries(given).filter(([key]) => key in keys)), target), ...out };
      }
    }
  }
  return out;
}

/** A stylesheet with computed values: what `make` makes its {@link Vars} from. */
export interface SharedSpec extends Pick<ExposedSpec, 'keys'> {
  /** Each computed value, by its custom property. */
  readonly derived: Readonly<Record<string, unknown>>;

  /** What a custom property's text stands for. */
  readonly stands?: (key: string, text: string) => string;
}

/**
 * {@link everySheet} of a stylesheet with computed values, which `sheet`, its
 * key, adds to the page, in place of the one a hot reload ran before it.
 * Loaded after a `set()`, a lazy route's say, it computes from what each element
 * holds. What it refuses there is reported and left, each value by itself.
 * ponytail: an element in a shadow tree, or in no document yet, is not found;
 * the next `set()` on it reaches it.
 */
export function share<S extends SharedSpec>(make: (spec: S) => Vars, spec: S, sheet: string): Vars {
  const own = make(spec);
  const { keys, derived, stands } = spec;
  sheets ??= {};
  sheets[sheet] = [own, keys];
  if (typeof document !== 'undefined') {
    const parts = [{}, ...Object.entries(derived).map(([property, value]) => ({ [property]: value }))].map(part => make({ ...spec, derived: part }));
    for (const element of document.querySelectorAll('[style*="--"]')) {
      for (const [key, name] of Object.entries(keys)) {
        const text = element.style.getPropertyValue(`--${name}`).trim();
        if (text) {
          const given = { [key]: stands?.(key, text) ?? text };
          for (const part of parts) {
            try {
              writeVars(part, given, element);
            } catch (error) {
              console.error(error);
              if (part === parts[0]) {
                break;
              }
            }
          }
        }
      }
    }
  }
  return (given, target) => everySheet(own, given, target);
}

/**
 * Write what `vars` makes of `given` on `target`'s inline style, the document
 * root by default: one declaration per `--name`, and only a value the style
 * does not already hold, read from the style itself so a value set elsewhere is
 * never assumed (docs/perf/BENCHMARKS.md §10). All of it is made before any is
 * written, so a value refused changes nothing.
 */
export function writeVars(vars: Vars, given: ExportValues, target: StyleTarget = document.documentElement): void {
  const { style } = target;
  for (const [property, value] of Object.entries(vars(given, target))) {
    if (style.getPropertyValue(property) !== value) {
      style.setProperty(property, value);
    }
  }
}
