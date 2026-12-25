/* An author's functions, as `use.md` describes them, for the tests that run them in a compile and in a page. */
import { color, compare, dimension, keyword, list, operate, quoted } from '@jesscss/core';

export const double = size => dimension(size.number * 2, size.unit);
export const written = size => `${size.number * 2}${size.unit}`;
export const inset = size => `calc(100% - ${size})`;
export const scale = (size, by) => operate('*', size, by);
export const larger = (a, b) => compare('>', a, b) ? a : b;
export const halved = n => (n.number ?? 0) / 2;
export const isBig = size => size.number > 5;
export const kind = value => value.type;
export const inverted = given => color(given.rgb.map(channel => 255 - channel), given.alpha);
export const hex = given => `#${given.rgb.map(channel => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, '0')).join('')}`;
export const shout = text => quoted(`${text.value}!`, text.quote);
export const word = value => keyword(`${value}`.toUpperCase());
export const item = (items, at) => items.value[at.number];
export const count = items => items.value.length;
export const doubled = items => list(items.value.map(double), items.sep);
export const same = value => value;
export const pair = a => [a, a];
export const copied = a => ({ ...a, number: a.number * 2 });
export const lookalike = () => ({ type: 'button' });
