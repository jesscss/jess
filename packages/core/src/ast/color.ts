/**
 * The COLOR model + byte-faithful color serializer for the value domain. Colorspace
 * math (hsl↔rgb) and scalar/hex emit for a `Color` value live here; dimension /
 * quoted / list emit stays in `serialize-value.ts`. Emit is FREE FUNCTIONS over
 * pure data — no node is constructed, no `render()` walk.
 *
 * HARD MODULE BOUNDARY: imports only the `Color` type + the shared `round` +
 * the shared output number policy.
 */
import type { Color } from './value-eval.js';
import { round } from './round.js';
import { formatNumber } from './format-number.js';
import { convertValue } from './value-units.js';

/* color-format enum, mirrored from the legacy engine's ColorFormat (opaque `number`). */
export const HEX = 0;
export const RGB = 1;
export const HSL = 2;

/**
 * Whether a colour is written with a `none` channel, which a computed colour reads as 0 and a mix leaves to the browser.
 * TODO: read from a missing-channel mark set where `none` is parsed; a `Color` keeps no such field, so this reads its bytes.
 */
export const holdsNone = (color: Pick<Color, 'authored' | 'raw'>): boolean => color.authored === true && /\bnone\b/i.test(color.raw);

export const clamp = (v: number, max: number): number => Math.min(Math.max(v, 0), max);

/** HSL(h deg, s 0-1, l 0-1) -> RGB 0-255, byte-identical to Color._rgb HSL branch. */
export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = h / 360;
  if (s === 0) {
    const v = l * 255;
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number): number => {
    if (t < 0) {
      t += 1;
    }
    if (t > 1) {
      t -= 1;
    }
    if (t < 1 / 6) {
      return p + (q - p) * 6 * t;
    }
    if (t < 1 / 2) {
      return q;
    }
    if (t < 2 / 3) {
      return p + (q - p) * (2 / 3 - t) * 6;
    }
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const r = hue2rgb(p, q, hue + 1 / 3);
  const g = hue2rgb(p, q, hue);
  const b = hue2rgb(p, q, hue - 1 / 3);
  return [r * 255, g * 255, b * 255];
}

/**
 * `hwb()` to sRGB on 0–255 (css-color-4 §8): the hue's full colour scaled between
 * the whiteness and the blackness, whose sum at or above 1 is a grey.
 */
export function hwbToRgb(h: number, w: number, b: number): [number, number, number] {
  const sum = w + b;
  if (sum >= 1) {
    const grey = (w / sum) * 255;
    return [grey, grey, grey];
  }
  const [r, g, bl] = hslToRgb(h, 1, 0.5);
  const scale = 1 - sum;
  return [r * scale + w * 255, g * scale + w * 255, bl * scale + w * 255];
}

/** The hsl lightness, 0-1, of RGB 0-255: {@link rgbToHsl}'s `l` without the hue and saturation, for a reader of lightness alone. */
export const rgbLightness = (r: number, g: number, b: number): number => (Math.max(r, g, b) / 255 + Math.min(r, g, b) / 255) / 2;

/** RGB 0-255 -> HSL(h deg, s 0-1, l 0-1), byte-identical to Color._hsl RGB branch. */
export function rgbToHsl(r0: number, g0: number, b0: number): [number, number, number] {
  const r = r0 / 255, g = g0 / 255, b = b0 / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);

  /* The same `l` as rgbLightness, which lightness() reads alone; the two stay equal (color-lightness.test.ts). */
  const l = (max + min) / 2;
  let h: number, s: number;
  if (max === min) {
    h = s = 0;
  } else {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h * 360, s, l];
}

/**
 * The RAW (unrounded, unclamped) rgb of a color, as a fresh triple. `colorRgb`
 * rounds/clamps on top; color arithmetic operates on this.
 */
export function colorSourceRgb(c: Color): [number, number, number] {
  return [c.rgb[0], c.rgb[1], c.rgb[2]];
}

/**
 * Concrete RGB (clamped 0-255, rounded) for a color — the value the legacy
 * `get rgb()` returns. Rounds/clamps the raw `colorSourceRgb`.
 */
export function colorRgb(c: Color): [number, number, number] {
  const [r, g, b] = colorSourceRgb(c);
  return [clamp(round(r), 255), clamp(round(g), 255), clamp(round(b), 255)];
}

/** Serialize a color to hex — `#rrggbb`, with a trailing `aa` byte when alpha < 1. */
export function toHex(c: Color): string {
  const values = colorRgb(c) as number[];
  const alpha = clamp(c.alpha, 1);
  if (alpha < 1) {
    values.push(round(alpha * 255));
  }
  let out = '#';
  for (const v of values) {
    const hex = v.toString(16);
    out += hex.length === 1 ? `0${hex}` : hex;
  }
  return out;
}

/**
 * The serialized alpha text — the authored `%` spelling when the alpha was written
 * as a percent, else the decimal alpha. BOTH branches go through the shared output
 * number policy ({@link formatNumber}); the percent branch used an 8-dp `round`,
 * which ruling V4 forbids (no fixed decimal-places rounding) and which annihilated
 * any percent below ~5e-9 to `0%`.
 */
function alphaText(c: Color, a: number, num: (v: number) => string): string {
  return c.alphaPct !== undefined ? `${num(c.alphaPct)}%` : num(a);
}

/**
 * Serialize a color in scalar syntax. A spelling the author wrote (`c.authored`) wins;
 * else format-based emit (RGB/HSL/HEX). The optional SOURCE-FORMAT state
 * (`rgbPct`/`alphaPct`/`hueUnit`) reproduces an un-operated constructor's authored
 * spelling (`%` channels, `%` alpha, hue unit); when absent the emit is the
 * canonical no-source branch (`${rgb[idx]}` / `${alpha}`).
 *
 * `num` spells each channel number and `comma` joins legacy comma-form
 * arguments; compressed output passes its own (`compress.ts` owns that spelling).
 */
export function serializeColor(c: Color, num: (v: number) => string = formatNumber, comma = ', '): string {
  if (c.authored) {
    return c.raw;
  }
  const format = c.format ?? HEX;
  if (format === RGB) {
    const rgb = colorRgb(c);
    const pct = c.rgbPct;
    const chan = (idx: number): string =>
      pct?.[idx] !== undefined ? `${num(clamp(pct[idx]!, 100))}%` : `${rgb[idx]}`;
    const r = chan(0), g = chan(1), b = chan(2);
    const a = clamp(c.alpha, 1);
    const modern = c.modernSyntax === true;
    if (modern) {
      return a < 1 ? `rgb(${r} ${g} ${b} / ${alphaText(c, a, num)})` : `rgb(${r} ${g} ${b})`;
    }
    return a < 1 ? `rgba(${r}${comma}${g}${comma}${b}${comma}${alphaText(c, a, num)})` : `rgb(${r}${comma}${g}${comma}${b})`;
  }
  if (format === HSL) {
    const [h, s, l] = c.hsl ?? rgbToHsl(c.rgb[0], c.rgb[1], c.rgb[2]);
    const a = clamp(c.alpha, 1);
    const hue = num(c.hueUnit === undefined || c.hueUnit === 'deg' ? h : convertValue(h, 'deg', c.hueUnit));
    const S = num(clamp(s, 1) * 100);
    const L = num(clamp(l, 1) * 100);
    const modern = c.modernSyntax === true;

    /*
     * Legacy hue-unit rule: modern defaults to `deg` when unauthored; the
     * comma form preserves the authored unit (empty when unitless/derived).
     */
    const hueUnit = modern ? (c.hueUnit || 'deg') : (c.hueUnit ?? '');
    if (modern) {
      return a < 1 ? `hsl(${hue}${hueUnit} ${S}% ${L}% / ${alphaText(c, a, num)})` : `hsl(${hue}${hueUnit} ${S}% ${L}%)`;
    }
    return a < 1
      ? `hsla(${hue}${hueUnit}${comma}${S}%${comma}${L}%${comma}${alphaText(c, a, num)})`
      : `hsl(${hue}${hueUnit}${comma}${S}%${comma}${L}%)`;
  }
  return toHex(c);
}
