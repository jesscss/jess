/**
 * The CSS forms of `css-forms.jess` as JavaScript over known values, which a
 * page computes with (`@jesscss/core/known-form`), for `build-css-forms.mjs`.
 */
import { formChannels } from '@jesscss/core/form';

/** Thrown for a form a page has no use for: one only what the browser alone knows takes, or whose channels are its parameters (Sass's `color.change`) or scaled `rgb()` ones (`mix-over`). */
class BrowserOnly extends Error {}

const EXACT = { '+': 'addExact', '-': 'subExact', '*': 'mulExact' };

const FUNCTIONS = {
  calc: a => a,
  abs: a => `Math.abs(${a})`,
  sign: a => `Math.sign(${a})`,
  rem: (a, b) => `${a} % ${b}`,
  clamp: (low, a, high) => `Math.max(${low}, Math.min(${a}, ${high}))`,
  round: (a, b, c) => c === undefined ? `toStep(${a}, ${b})` : `Math.${a === 'up' ? 'ceil' : 'floor'}(${b} / ${c}) * ${c}`
};

/** A form's math as JavaScript on numbers, a parameter under its own name. */
function math(value) {
  switch (value.type) {
    case 'Keyword':
      return value.src;
    case 'Dimension':
      return String(value.number);
    case 'Lookup':
      return `$${value.name}`;
    case 'Block':
      return math(value.value);
    case 'Operation': {
      const [left, right] = [math(value.left), math(value.right)];

      /* A percentage only the browser knows, divided by one. */
      if (value.operator === '/' && value.right.unit === '%') {
        break;
      }
      return value.operator === '/' ? `${left} / ${right}` : `${EXACT[value.operator]}(${left}, ${right})`;
    }
    case 'FunctionCall':
      if (FUNCTIONS[value.name] !== undefined) {
        return FUNCTIONS[value.name](...value.args.map(arg => math(arg.value)));
      }
  }
  throw new BrowserOnly();
}

/** The channels each space binds, in the order its form gives them. */
const CHANNELS = { hsl: ['h', 's', 'l', 'alpha'], rgb: ['r', 'g', 'b', 'alpha'], hwb: [] };
const NAMED = { white: 255, black: 0 };

/** One side of a `color-mix()`, a parameter or a colour the form names, and its weight. */
function mixSide(side) {
  const [color, weight] = Array.isArray(side) ? side : [side];
  const channel = NAMED[color.src];
  if (color.type !== 'Lookup' && channel === undefined) {
    throw new BrowserOnly();
  }
  return [color.type === 'Lookup' ? math(color) : `{ rgb: [${channel}, ${channel}, ${channel}], alpha: 1 }`, weight && math(weight)];
}

/** A form as `@jesscss/core/known-form` computes it. */
function known(value, params) {
  const names = params.map(param => `$${param.name}`);
  const color = Array.isArray(value.args[0].value) || value.name === 'color-mix' ? formChannels(value) : undefined;
  if (color?.space === 'mix') {
    const [first, second] = color.slots.map(mixSide);
    return `mixForm((${names.join(', ')}) => [${first[0]}, ${first[1]}, ${second[0]}])`;
  }
  if (color !== undefined) {
    if (color.relative && (color.space === 'hwb' || (color.space === 'rgb' && color.kinds[0] === 1) || color.slots.slice(0, 3).some(slot => slot.type === 'Lookup'))) {
      throw new BrowserOnly();
    }
    const channels = color.slots.map(math);
    const alpha = channels.length === 4 ? [] : [color.relative ? 'alpha' : '1'];
    const read = [...CHANNELS[color.space], ...color.relative ? names.slice(1) : names];
    return `${color.space}Form(${color.space === 'hsl' ? `[${color.kinds.slice(0, 3).join(', ')}], ` : ''}(${read.join(', ')}) => [${[...channels, ...alpha].join(', ')}])`;
  }
  return `mathForm(${names.length === 1 ? names[0] : `(${names.join(', ')})`} => ${math(value)}${JSON.stringify(value).includes('"%"') ? ', \'%\'' : ''})`;
}

/** {@link known}, or `browserOnly`. */
export function knownForm(value, params) {
  try {
    return `/* @__PURE__ */ ${known(value, params)}`;
  } catch (error) {
    if (error instanceof BrowserOnly) {
      return 'browserOnly';
    }
    throw error;
  }
}

export const IMPORTS = ['addExact', 'browserOnly', 'hslForm', 'hwbForm', 'mathForm', 'mixForm', 'mulExact', 'rgbForm', 'subExact', 'toStep'];
