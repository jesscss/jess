import { colorRgbRounded, dimension, define, checkColor } from '@jesscss/core/value';

/** Less/Sass `blue()` over the canonical value domain. */
const blue = /* @__PURE__ */ define('blue', {
  params: [{ name: 'color', type: 'Color', check: checkColor }] as const,
  body: color => dimension(colorRgbRounded(color)[2])
});

export default blue;
