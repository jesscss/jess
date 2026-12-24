/**
 * An `rgb()` or `hsl()` written as text, for a browser page (ledger A4): the
 * colour the compile reads of it (`css-color.ts`), without the evaluator.
 *
 * HARD MODULE BOUNDARY: the value domain.
 */
import { clamp, HSL, hslToRgb, RGB } from './color.js';
import { ColorValueNode, HslColorValueNode } from './node-ctors.js';
import type { Color } from './value-eval.js';

type Mutable<T> = { -readonly [P in keyof T]: T[P] };

/**
 * An `rgb()` or `hsl()`, or its `a` spelling, of three or four plain numbers,
 * percentages or a hue in `deg`. ponytail: no `none`, `from`, math or other
 * angle unit, and commas and a `/` count as spaces; each is more script on the
 * page.
 */
const CALL = /^(?:rgb|hsl)a?\((?:\s*[-+]?[\d.]+(?:%|deg)?\s*(?:[,/\s]|\)$)){3,4}$/i;

/** Whether a page reads the colour `text` calls. */
export const isColorCall = (text: string): boolean => CALL.test(text);

/** The colour of an {@link isColorCall}, spelled `call`. */
export function readColorCall(call: string): Color {
  const rgb = /^r/i.test(call);
  const [a = 0, b = 0, c = 0, alpha = 1] = (call.match(/[-+.\d]+%?/g) ?? []).map((text, i) => {
    const number = parseFloat(text);
    const percent = text.endsWith('%');
    return i < 3 && rgb ? percent ? number * 255 / 100 : number : percent || (i % 3 > 0) ? number / 100 : number;
  });
  const hsl = [((a % 360) + 360) % 360, clamp(b, 1), clamp(c, 1)] as const;
  const color: Mutable<Color> = rgb
    ? new ColorValueNode([clamp(a, 255), clamp(b, 255), clamp(c, 255)], clamp(alpha, 1), RGB, call)
    : new HslColorValueNode(hslToRgb(...hsl), clamp(alpha, 1), hsl, HSL, call);
  color.src = call;
  if (!call.includes(',')) {
    color.modernSyntax = true;
  }
  return color;
}
