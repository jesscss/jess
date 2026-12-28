import type { Fn } from '@jesscss/core/value';
import { colorRawRgb, colorRgbRounded, color, HEX, define, checkColor } from '@jesscss/core/value';
import { requireColor } from './color-helper.js';

const hex2 = (v: number): string => {
  const h = v.toString(16);
  return h.length === 1 ? `0${h}` : h;
};

/**
 * `argb(color)` — the `#AARRGGBB` string (alpha FIRST), byte-faithful to `less/argb`:
 * `Math.round(alpha * 255)` then the rounded rgb channels. Carried as a verbatim
 * `src` so the color emits that exact hex.
 */
export const argb: Fn = /* @__PURE__ */ define('argb', {
  params: [{ type: 'Color', check: checkColor }],
  body: (c) => {
    const given = requireColor(c);
    const [r, g, b] = colorRgbRounded(given);
    const a = Math.round(given.alpha * 255);
    const src = `#${hex2(a)}${hex2(r)}${hex2(g)}${hex2(b)}`;
    return color(colorRawRgb(given), given.alpha, HEX, { raw: src });
  }
});
