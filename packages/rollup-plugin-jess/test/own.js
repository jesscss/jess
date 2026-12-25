/* An author's functions, as `use.md` describes them, for the tests that run them in a compile and in a page. */
export const double = size => `${size.value * 2}${size.unit}`;
export const scale = (size, by) => size.operate(null, '*', by);
export const larger = (a, b) => a.compare(b) === 1 ? a : b;
export const halved = n => (parseFloat(n.value) || 0) / 2;
export const isBig = size => size.value > 5;
export const kind = value => value.type;
export const inverted = color => new color.constructor(color.rgb.map(channel => 255 - channel), color.alpha);
export const red = color => color.rgb[0];
export const hex = color => `#${color.rgb.map(channel => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, '0')).join('')}`;
export const shout = text => new text.constructor(text.quote, `${text.value}!`, text.escaped);
export const word = value => `${value}`.toUpperCase();
export const item = (list, at) => list.value[at.value];
export const count = list => list.value.length;
export const same = value => value;

/** A list and an object. */
export const steps = size => [size, `${size.value * 2}${size.unit}`];
export const sizes = size => ({ sm: size, lg: { x: `${size.value * 4}${size.unit}` } });
