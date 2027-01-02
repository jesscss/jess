/**
 * Pure, classification-driven byte folds for `output.compress`. Every function
 * here receives a value whose CLASSIFICATION is already known (a hex color, a
 * dimension's canonical bytes, a composed selector header) — none re-tokenizes
 * or re-classifies a serialized value string to decide what it is. The serializer
 * calls these only in the `Color`/`Dimension`/selector positions where the node
 * type (or typed value) has already selected the fold.
 *
 * See docs/less/advanced/compressed-output.md for the settled spec.
 */
import { parseHex } from './literal-tag.js';
import { shortestColorName } from './color-names.js';
import { colorRgb, HEX, RGB, serializeColor } from './color.js';
import { quotedName, stringEnd } from './css-syntax.js';
import { formatNumber } from './format-number.js';
import { delimiterClose, delimiterOpen, isValueGroupArray, joinGroup, sepGlue, writtenText, type EvalValue, type ValueGroup } from './value-eval.js';
import { groupItems, groupSeparator } from './value-list.js';

const hx = (v: number): string => {
  const h = (v & 255).toString(16);
  return h.length === 1 ? `0${h}` : h;
};

/**
 * Fold `#rrggbb`→`#rgb` and `#rrggbbaa`→`#rgba` when EACH channel's nibble pair
 * repeats (`#ffffff`→`#fff`, `#ffffffff`→`#ffff`); any other hex is returned
 * unchanged. Case-insensitive on the pair comparison; the returned digits keep
 * the input's own casing.
 */
function foldHex(hex: string): string {
  const body = hex.slice(1);
  if (body.length !== 6 && body.length !== 8) {
    return hex;
  }
  for (let i = 0; i < body.length; i += 2) {
    if (body[i]!.toLowerCase() !== body[i + 1]!.toLowerCase()) {
      return hex;
    }
  }
  let out = '#';
  for (let i = 0; i < body.length; i += 2) {
    out += body[i];
  }
  return out;
}

/**
 * The shortest spelling of a color from rgb ints (0-255) + alpha (0-1): the
 * shorter of its folded hex and a named color (opaque only). Ties keep the hex
 * (`#ffffff`→`#fff`, not `white`); a strictly-shorter name wins (`#ff0000`→`red`).
 */
export function shortestColor(r: number, g: number, b: number, alpha: number): string {
  const hex = `#${hx(r)}${hx(g)}${hx(b)}${alpha < 1 ? hx(Math.round(alpha * 255)) : ''}`;
  const folded = foldHex(hex);
  const name = shortestColorName(r, g, b, alpha);
  return name !== undefined && name.length < folded.length ? name : folded;
}

/**
 * A color written `text`, as its hex or name when that is shorter
 * (`rgba(0,0,0,.65)`→`#000000a6`). Only whole channels of 0-255, and an alpha of
 * up to two decimals, which reads back from its hex byte as the same number
 * (CSS Color 4 §15.2); any other color stays as written.
 */
function shortestRgb(channels: readonly number[], text: string): string {
  const [r = 0, g = 0, b = 0, alpha = 1] = channels;
  if (!(alpha >= 0 && alpha <= 1 && Math.round(alpha * 100) / 100 === alpha) || ![r, g, b].every(channel => Number.isInteger(channel) && channel >= 0 && channel <= 255)) {
    return text;
  }
  const short = shortestColor(r, g, b, alpha);
  return short.length < text.length ? short : text;
}

/** An `rgb()` or `rgba()` call of plain numbers between commas, as {@link shortestRgb}; any other call as it is written. */
function compressCall(name: string, args: ValueGroup, text: string): string {
  if ((name !== 'rgb' && name !== 'rgba') || groupSeparator(args) !== ',') {
    return text;
  }
  const channels: number[] = [];
  for (const arg of groupItems(args)) {
    if (isValueGroupArray(arg) || arg.type !== 'Dimension' || arg.unit !== '') {
      return text;
    }
    channels.push(arg.number);
  }
  return channels.length === 3 || channels.length === 4 ? shortestRgb(channels, text) : text;
}

/** A `url()` without the quotes around its address, when that is a valid url-token without them (CSS Syntax 3 §4.3.6). */
const compressUrl = (text: string): string =>
  text.replace(/^url\((["'])([^\s"'()\\\p{Cc}]+)\1\)$/u, 'url($2)');

/**
 * The shortest spelling of a `#hex` COLOR LITERAL. The hex fold works on the
 * literal's OWN digits (so `#ffffffff`→`#ffff`, preserving the alpha nibble rather
 * than collapsing an opaque `aa` away); a named color substitutes only when the
 * color is opaque and the name is strictly shorter (`#ff0000`→`red`).
 */
export function shortestColorFromHex(src: string): string {
  const folded = foldHex(src.toLowerCase());
  const { rgb, alpha } = parseHex(src);
  const name = shortestColorName(rgb[0], rgb[1], rgb[2], alpha);
  return name !== undefined && name.length < folded.length ? name : folded;
}

/**
 * Trim a dimension's leading zero (`0.5`→`.5`, `-0.5`→`-.5`) and trailing
 * fractional zeros (`1.50`→`1.5`, `10.00px`→`10px`), KEEPING the unit (`0px`
 * stays `0px`). Operates on the Dimension value's already-canonical `bytes`, so
 * it is a spelling trim, not a re-parse; a spelling it does not recognize (an
 * exponent, a non-numeric leader) is returned unchanged.
 */
export function compressDimensionBytes(bytes: string): string {
  const m = /^([+-]?)(\d*)(\.\d+)?(.*)$/u.exec(bytes);
  if (m === null || (m[2] === '' && m[3] === undefined)) {
    return bytes;
  }
  const sign = m[1]!;
  let int = m[2]!;
  let frac = m[3] ?? '';
  const unit = m[4]!;
  if (frac !== '') {
    frac = frac.replace(/0+$/u, '');
    if (frac === '.') {
      frac = '';
    }
    if (frac !== '' && int === '0') {
      int = '';
    }
  }
  return `${sign}${int}${frac}${unit}`;
}

/** A computed number in compressed spelling (`0.5`→`.5`). */
const compressedNumber = (n: number): string => compressDimensionBytes(formatNumber(n));

/**
 * A typed value's compressed bytes, folded by its result type: a dimension
 * zero-trimmed, a hex color to the shortest of {folded hex, name}, a
 * function-form color compact in the same form, a comma list tightened. A
 * color still spelled by its name is a named-color keyword and stays verbatim
 * (ledger O3). Any other value keeps its bytes.
 */
export function emitCompressed(v: EvalValue): string {
  if (typeof v === 'string') {
    return v;
  }
  if (isValueGroupArray(v)) {
    return joinGroup(v, ' ', emitCompressed);
  }
  switch (v.type) {
    case 'Dimension':
      return compressDimensionBytes(v.raw);
    case 'Color': {
      if (v.format === RGB && v.modernSyntax !== true && v.rgbPct === undefined) {
        return shortestRgb([...colorRgb(v), v.alpha], serializeColor(v, compressedNumber, ','));
      }

      /* A color still spelled by its NAME is a named-color keyword: verbatim. */
      if (v.authored && v.raw.charCodeAt(0) !== 35 /* # */) {
        return v.raw;
      }
      if (v.format === HEX) {
        const [r, g, b] = colorRgb(v);
        return shortestColor(r, g, b, v.alpha);
      }
      return serializeColor(v, compressedNumber, ',');
    }
    case 'List':
      return joinGroup(v.value, sepGlue(v.sep, true), emitCompressed);

    /* The group's own value compressed, as it is written bare (`[a, b]` → `[a,b]`). */
    case 'Block':
      return v.escaped === true
        ? `~(${emitCompressed(v.value)})`
        : `${delimiterOpen(v.delimiter)}${emitCompressed(v.value)}${delimiterClose(v.delimiter)}`;
    case 'Any':
      return writtenText(v);
    case 'Url':
      return compressUrl(v.raw);
    case 'FunctionCall':
      return compressCall(v.name, v.args, v.raw);
    default:
      return v.raw;
  }
}

/**
 * Collapse combinator whitespace in a COMPOSED selector header (`.a > .b`→
 * `.a>.b`, `.a + .b`→`.a+.b`, `.a ~ .b`→`.a~.b`), leaving the descendant space
 * intact. Quote- and attribute-bracket-aware so a ` > ` inside `[title="a > b"]`
 * or a quoted string is never touched; combinators inside pseudo parens
 * (`:has(.a > .b)`) DO collapse, and so does the space after a comma (`:not(.a, .b)`). The header is a serializer-composed string, so
 * this is a whitespace transform, not a re-classification of the selector.
 *
 * An attribute value that is an identifier loses its quotes (`[type="text"]`→
 * `[type=text]`): Selectors 4 §6.1 takes either, and they mean the same.
 */
export function compressSelectorHeader(header: string): string {
  if (header.indexOf(' ') === -1 && header.indexOf('[') === -1) {
    return header;
  }
  let out = '';
  let bracket = 0;
  for (let i = 0; i < header.length; i++) {
    const c = header[i]!;
    if (c === '"' || c === '\'') {
      quotedName.lastIndex = i;
      const name = bracket > 0 ? quotedName.exec(header)?.[2] : undefined;
      const end = stringEnd(header, i);
      out += name ?? header.slice(i, end + 1);
      i = end;
      continue;
    }
    if (c === '\\') {
      out += header.slice(i, i + 2);
      i++;
      continue;
    }
    if (c === '[') {
      bracket++;
      out += c;
      continue;
    }
    if (c === ']') {
      bracket = bracket > 0 ? bracket - 1 : 0;
      out += c;
      continue;
    }
    if (c === ',' && bracket === 0 && header[i + 1] === ' ') {
      out += c;
      i++;
      continue;
    }
    if (
      bracket === 0
      && c === ' '
      && (header[i + 1] === '>' || header[i + 1] === '+' || header[i + 1] === '~')
      && header[i + 2] === ' '
    ) {
      out += header[i + 1];
      i += 2; // skip combinator + trailing space
      continue;
    }
    out += c;
  }
  return out;
}
