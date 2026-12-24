/**
 * A built-in's CSS form over values a page knows (ledger A4): what `defineForm`
 * computes when every input is known, without the evaluator that prints the form
 * when one is not. `@jesscss/fns/less/runtime`, which a page imports, is built
 * over this module in place of `./form.js`, and over `css-forms.known.generated.ts`,
 * the same forms as JavaScript (`scripts/build-css-forms.mjs`), in place of
 * their trees. A form is one of the four shapes below, so a page bundles only
 * those of the functions it calls.
 *
 * HARD MODULE BOUNDARY: the value domain.
 */
import { hslFrom, hwbFrom, mixed, originHsl, originRgb, rgbFrom, type Hsla, type OriginColor, type Rgba } from './css-color.js';
import { clamp, HEX, RGB } from './color.js';
import { define } from './define.js';
import type { Fn, ParamSpec } from './functions/types.js';
import { isValueGroupArray, type Color, type Dimension, type ValueGroup } from './value-eval.js';
import { makeColorHsl, makeColorRgb, makeDimension } from './value-factory.js';
import { DimensionValueNode } from './node-ctors.js';

/** A relative `hsl()` keeps its input's format, in legacy syntax whatever its input's (Q14, not yet ruled). */
export const hslSpelled = ([h, s, l, alpha]: Hsla, input: Color): Color =>
  makeColorHsl([h, s, l], alpha, alpha < 1 && input.alpha >= 1 && input.format === HEX ? RGB : input.format);

/** A `color-mix()` keeps its input's format, or the one its built-in names once translucent, in legacy syntax (Q14). */
export const mixSpelled = ([r, g, b, alpha]: Rgba, input: Color, format: number | undefined): Color =>
  makeColorRgb([r, g, b], alpha, alpha < 1 ? format ?? input.format : input.format);

/**
 * A built-in that names a format has it, in legacy syntax. Any other keeps its
 * input's format and syntax until the result is translucent, when a hex that had
 * no alpha digit of its own turns to `rgb()`.
 */
export const rgbSpelled = ([r, g, b, alpha]: Rgba, input: Color | undefined, format: number | undefined): Color =>
  format !== undefined || input === undefined
    ? makeColorRgb([r, g, b], alpha, format ?? RGB)
    : makeColorRgb([r, g, b], alpha, alpha < 1 ? translucentHex(input) : input.format, { modernSyntax: input.modernSyntax === true });

/** A translucent result's format from a colour without its own: hex only from a hex with an alpha digit. */
function translucentHex({ format, src }: Color): number {
  const hexDigits = typeof src === 'string' && src.startsWith('#') ? src.length - 1 : 0;
  return format === HEX && (hexDigits === 4 || hexDigits === 8) ? HEX : RGB;
}

/** A form: its result for what a call bound its parameters to, in the format its function names. */
export type KnownForm = (slots: readonly ValueGroup[], format: number | undefined) => Color | Dimension;

/** What `defineForm`'s functions return: a form and what its parameters bind. */
export type FormCall = readonly [form: KnownForm, ...slots: readonly ValueGroup[]];
export type FormSlot = ValueGroup;

export const isDimension = (value: ValueGroup | undefined): value is Dimension =>
  value !== undefined && !isValueGroupArray(value) && value.type === 'Dimension';

const isColor = (value: ValueGroup | undefined): value is Color =>
  value !== undefined && !isValueGroupArray(value) && value.type === 'Color';

/** What only the browser knows: a page has none of it, as its values are read from text that holds no such call. */
export function browserOnly(): never {
  throw new TypeError('The runtime computes only values it knows.');
}

const color = (value: ValueGroup | undefined): Color => isColor(value) ? value : browserOnly();
const number = (value: ValueGroup | undefined): number => isDimension(value) ? value.number : browserOnly();

/** `hsl(from <color> …)`: `channels` of the origin's and the form's other parameters. */
export const hslForm = (kinds: readonly number[], channels: (h: number, s: number, l: number, alpha: number, ...slots: number[]) => Hsla): KnownForm => ([input, ...slots]) => {
  const from = color(input);
  const hsl = originHsl(from);
  return hslSpelled(hslFrom(channels(hsl[0]!, hsl[1]! * 100, hsl[2]! * 100, from.alpha, ...slots.map(number)), kinds, hsl) ?? browserOnly(), from);
};

/** `rgb(from <color> …)`. */
export const rgbForm = (channels: (r: number, g: number, b: number, alpha: number, ...slots: number[]) => Rgba): KnownForm => ([input, ...slots], format) => {
  const from = color(input);
  const [r, g, b] = originRgb(from);
  const out = channels(r, g, b, clamp(from.alpha, 1), ...slots.map(number));
  return rgbSpelled([rgbFrom(out[0], r, 2) ?? browserOnly(), rgbFrom(out[1], g, 2) ?? browserOnly(), rgbFrom(out[2], b, 2) ?? browserOnly(), clamp(out[3], 1)], from, format);
};

/** `hwb(…)`. */
export const hwbForm = (channels: (...slots: number[]) => Rgba): KnownForm => (slots, format) =>
  rgbSpelled(hwbFrom(...channels(...slots.map(number))), undefined, format);

/** `color-mix(in srgb, <color> <weight>, <color>)`, a colour the form names (`white`) as its channels; its input is the first parameter. */
export const mixForm = (parts: (...slots: readonly ValueGroup[]) => readonly [first: ValueGroup | OriginColor, weight: ValueGroup | undefined, second: ValueGroup | OriginColor]): KnownForm => (slots, format) => {
  const [first, weight, second] = parts(...slots);
  return mixSpelled(mixed(origin(first), origin(second), weight === undefined ? 50 : number(weight)), color(slots[0]), format);
};

const origin = (value: ValueGroup | OriginColor): OriginColor => 'type' in value || 'length' in value ? color(value) : value;

/** Math on numbers, in `unit`, else in the unit one of them has. */
export const mathForm = (of: (...slots: number[]) => number, unit?: string): KnownForm => slots =>
  makeDimension(of(...slots.map(number)), unit ?? slots.flatMap(slot => isDimension(slot) && slot.unit !== '' ? [slot.unit] : [])[0] ?? '');

/** A function defined by a CSS form (`css-form.ts` `defineForm`), over known values. */
export function defineForm(name: string, spec: { readonly params: readonly ParamSpec[]; readonly form: (...args: never[]) => FormCall | Color; readonly format?: number; readonly filter?: boolean }): Fn {
  return define(name, {
    params: spec.params,
    body: (...args: unknown[]) => {
      const call: FormCall | Color = Reflect.apply(spec.form, undefined, args);
      if ('type' in call) {
        return call;
      }
      const [form, ...slots] = call;
      return form(slots, spec.format);
    }
  });
}

/** A number a form reads, spelled only if something prints it. */
export const formNumber = (number: number, unit = ''): Dimension => new DimensionValueNode(number, unit, '');

export const knownUnit = (value: ValueGroup): string | undefined => isDimension(value) ? value.unit : undefined;

/* What `./form.js` writes over what only the browser knows. */
export { browserOnly as asNumber, browserOnly as aroundUnit, browserOnly as channelForm, browserOnly as formMath };

/* What `css-forms.known.generated.ts` computes with. */
export { addExact, mulExact, subExact } from './decimal.js';
export { toStep } from './css-math.js';
