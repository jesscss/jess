import type { Fn } from '@jesscss/core/value';
import { color as hexColor, colorRgbRounded, parseHex, namedColor, define, checkKinds } from '@jesscss/core/value';

const HEX_RE = /^#([A-Fa-f0-9]{8}|[A-Fa-f0-9]{6}|[A-Fa-f0-9]{3,4})$/;

/**
 * `color(c)` — parse a quoted string into a color, or normalize a color arg.
 * Byte-faithful to `less/color`:
 *  - a Color whose source spelling names a CSS color → re-emit as HEX (drop node);
 *    otherwise return it unchanged (verbatim hex passes through).
 *  - a Quoted naming a CSS color → HEX; a quoted hex string → that hex verbatim;
 *    anything else throws.
 *  - unquoted text (`~"#40a9ff"`, a JavaScript result) reads as a Quoted does.
 *
 * NOTE: the legacy `@jesscss/fns` adapter THROWS on the quoted-string form here
 * (cross-boundary `instanceof` mishandles the reconstructed Quoted), so this fn is
 * validated directly against Less 4.x, not the adapter (differential asserts built-in
 * = Less 4.x for the quoted cases).
 */
export const color: Fn = /* @__PURE__ */ define('color', {
  params: [{ type: ['Color', 'Quoted', 'Any'], check: checkKinds }],
  body: (arg) => {
    if (arg.type === 'Color') {
      const c = arg;
      const named = c.authored ? namedColor(c.raw) : undefined;
      if (named) {
        return hexColor(colorRgbRounded(c), c.alpha);
      }
      return c;
    }
    if (arg.type !== 'Quoted' && arg.type !== 'Any') {
      throw new TypeError('Expected a color or quoted value');
    }
    const value = arg.value;
    const named = namedColor(value);
    if (named) {
      return hexColor(named.rgb, named.alpha);
    }
    if (HEX_RE.test(value)) {
      const { rgb, alpha } = parseHex(value);
      return hexColor(rgb, alpha, undefined, { raw: value });
    }
    throw new Error('argument must be a color keyword or 3|4|6|8 digit hex e.g. #FFF');
  }
});
