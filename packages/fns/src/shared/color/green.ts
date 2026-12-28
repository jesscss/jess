import { colorRgbRounded, dimension, define, checkColor } from '@jesscss/core/value';

/** Less/Sass `green()` over the canonical value domain. */
const green = /* @__PURE__ */ define('green', {
  params: [{ name: 'color', type: 'Color', check: checkColor }] as const,
  body: color => dimension(colorRgbRounded(color)[1])
});

export default green;
