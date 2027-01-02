import { createRequire } from 'node:module';
import type { next } from '@csstools/css-syntax-patches-for-csstree';
import { fork, parse, type CssNode, type Lexer, type LexerMatchResult } from 'css-tree';
import type { CssDiagnosticMetadata, CssFeatureStatus, CssPropertyValueFact } from './types.js';

const require = createRequire(import.meta.url);
const syntaxPatches: { readonly next: typeof next } = require('@csstools/css-syntax-patches-for-csstree');
const webCssData: unknown = require('@vscode/web-custom-data/data/browsers.css-data.json');
const cssFunctions: unknown = require('css-functions-list/index.json');
const htmlTags: unknown = require('html-tags');
const knownCssProperties: unknown = require('known-css-properties');
const mathmlTagNames: unknown = require('mathml-tag-names');
const svgTags: unknown = require('svg-tags');

function ownValue(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}

function arrayField(value: unknown, key: string): readonly unknown[] {
  const field = ownValue(value, key);
  return Array.isArray(field) ? field : [];
}

function stringField(value: unknown, key: string): string | undefined {
  const field = ownValue(value, key);
  return typeof field === 'string' ? field : undefined;
}

function cssFeatureStatus(value: unknown): CssFeatureStatus | undefined {
  if (value === 'standard'
    || value === 'experimental'
    || value === 'nonstandard'
    || value === 'obsolete'
    || value === 'deprecated') {
    return value;
  }
  return undefined;
}

const cssProperties = arrayField(knownCssProperties, 'all')
  .filter((value): value is string => typeof value === 'string');

const CSS_PROPERTY_SET = new Set(cssProperties.map(property => property.toLowerCase()));
const CSS_PROPERTY_STATUS = new Map<string, CssFeatureStatus>();
const WEB_PROPERTY_SET = new Set(
  arrayField(webCssData, 'properties')
    .map((property) => {
      const name = stringField(property, 'name')?.toLowerCase();
      if (name !== undefined && name.length > 0) {
        const status = cssFeatureStatus(stringField(property, 'status'));
        if (status !== undefined) {
          CSS_PROPERTY_STATUS.set(name, status);
        }
      }
      return name;
    })
    .filter((name): name is string => typeof name === 'string' && name.length > 0)
);
const CSS_WIDE_KEYWORDS = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer']);
interface PropertyValueData {
  readonly restrictions: ReadonlySet<string>;
  readonly keywords: ReadonlySet<string>;
}

const AT_RULE_SET = new Set(
  arrayField(webCssData, 'atDirectives')
    .map(rule => stringField(rule, 'name')?.toLowerCase())
    .filter((name): name is string => typeof name === 'string' && name.length > 0)
);
const AT_RULE_DESCRIPTOR_SET = new Map<string, Set<string>>();
for (const property of arrayField(webCssData, 'properties')) {
  const name = stringField(property, 'name')?.toLowerCase();
  const atRule = stringField(property, 'atRule')?.toLowerCase();
  if (name === undefined || atRule === undefined || name.length === 0 || atRule.length === 0) {
    continue;
  }
  let descriptors = AT_RULE_DESCRIPTOR_SET.get(atRule);
  if (descriptors === undefined) {
    descriptors = new Set();
    AT_RULE_DESCRIPTOR_SET.set(atRule, descriptors);
  }
  descriptors.add(name);
}
AT_RULE_DESCRIPTOR_SET.get('@font-face')?.add('font-family');
const CSS_FUNCTION_SET = new Set(
  (Array.isArray(cssFunctions) ? cssFunctions : [])
    .map(fn => typeof fn === 'string' ? fn.toLowerCase() : undefined)
    .filter((name): name is string => typeof name === 'string' && name.length > 0)
);
const LENGTH_UNITS = new Set([
  'cap', 'ch', 'em', 'ex', 'ic', 'lh', 'rcap', 'rch', 'rem', 'rex', 'ric', 'rlh',
  'dvb', 'dvh', 'dvi', 'dvmax', 'dvmin', 'dvw',
  'lvb', 'lvh', 'lvi', 'lvmax', 'lvmin', 'lvw',
  'svb', 'svh', 'svi', 'svmax', 'svmin', 'svw',
  'vb', 'vh', 'vi', 'vw', 'vmin', 'vmax', 'vm',
  'px', 'mm', 'cm', 'in', 'pt', 'pc', 'q', 'mozmm',
  'fr',
  'cqw', 'cqh', 'cqi', 'cqb', 'cqmin', 'cqmax'
]);
const ANGLE_UNITS = new Set(['deg', 'grad', 'turn', 'rad']);
const TIME_UNITS = new Set(['s', 'ms']);
const FREQUENCY_UNITS = new Set(['hz', 'khz']);
const RESOLUTION_UNITS = new Set(['dpi', 'dpcm', 'dppx', 'x']);
const CSS_MATH_FUNCTIONS = new Set([
  'abs',
  'acos',
  'asin',
  'atan',
  'atan2',
  'calc',
  'clamp',
  'cos',
  'exp',
  'hypot',
  'log',
  'max',
  'min',
  'mod',
  'pow',
  'rem',
  'round',
  'sign',
  'sin',
  'sqrt',
  'tan'
]);
export const VENDOR_PREFIXED_PROPERTY_VALUES = new Set([
  '-moz-all',
  '-moz-calc',
  '-moz-crisp-edges',
  '-moz-element',
  '-moz-fit-content',
  '-moz-grab',
  '-moz-grabbing',
  '-moz-initial',
  '-moz-isolate',
  '-moz-isolate-override',
  '-moz-linear-gradient',
  '-moz-max-content',
  '-moz-min-content',
  '-moz-pre-wrap',
  '-moz-plaintext',
  '-moz-radial-gradient',
  '-moz-repeating-linear-gradient',
  '-moz-repeating-radial-gradient',
  '-moz-zoom-in',
  '-moz-zoom-out',
  '-ms-flexbox',
  '-ms-grid',
  '-ms-inline-grid',
  '-ms-linear-gradient',
  '-ms-radial-gradient',
  '-ms-repeating-linear-gradient',
  '-ms-repeating-radial-gradient',
  '-o-crisp-edges',
  '-o-linear-gradient',
  '-o-pre-wrap',
  '-o-radial-gradient',
  '-o-repeating-linear-gradient',
  '-o-repeating-radial-gradient',
  '-webkit-calc',
  '-webkit-cross-fade',
  '-webkit-filter',
  '-webkit-fit-content',
  '-webkit-flex',
  '-webkit-grab',
  '-webkit-grabbing',
  '-webkit-image-set',
  '-webkit-inline-flex',
  '-webkit-isolate',
  '-webkit-linear-gradient',
  '-webkit-max-content',
  '-webkit-min-content',
  '-webkit-plaintext',
  '-webkit-radial-gradient',
  '-webkit-repeating-linear-gradient',
  '-webkit-repeating-radial-gradient',
  '-webkit-sticky',
  '-webkit-zoom-in',
  '-webkit-zoom-out',
  '-xv-digits',
  '-xv-literal-punctuation',
  '-xv-no-punctuation',
  '-moz-arabic-indic',
  '-moz-bengali',
  '-moz-cjk-earthly-branch',
  '-moz-cjk-heavenly-stem',
  '-moz-devanagari',
  '-moz-ethiopic-numeric',
  '-moz-gujarati',
  '-moz-gurmukhi',
  '-moz-hangul',
  '-moz-hangul-consonant',
  '-moz-japanese-formal',
  '-moz-japanese-informal',
  '-moz-kannada',
  '-moz-khmer',
  '-moz-lao',
  '-moz-malayalam',
  '-moz-myanmar',
  '-moz-oriya',
  '-moz-persian',
  '-moz-simp-chinese-formal',
  '-moz-simp-chinese-informal',
  '-moz-tamil',
  '-moz-telugu',
  '-moz-thai',
  '-moz-trad-chinese-formal',
  '-moz-trad-chinese-informal'
]);
const RANGE_MEDIA_FEATURE_NAMES = [
  'aspect-ratio',
  'color',
  'color-index',
  'device-aspect-ratio',
  'device-height',
  'device-width',
  'height',
  'horizontal-viewport-segments',
  'monochrome',
  'resolution',
  'vertical-viewport-segments',
  'width'
];
const DISCRETE_MEDIA_FEATURE_NAMES = [
  'any-hover',
  'any-pointer',
  'color-gamut',
  'display-mode',
  'dynamic-range',
  'environment-blending',
  'forced-colors',
  'grid',
  'hover',
  'inverted-colors',
  'light-level',
  'nav-controls',
  'orientation',
  'overflow-block',
  'overflow-inline',
  'pointer',
  'prefers-color-scheme',
  'prefers-contrast',
  'prefers-reduced-data',
  'prefers-reduced-motion',
  'prefers-reduced-transparency',
  'scan',
  'scripting',
  'update',
  'video-color-gamut',
  'video-dynamic-range'
];
const MEDIA_FEATURE_NAME_SET = new Set([
  ...RANGE_MEDIA_FEATURE_NAMES,
  ...RANGE_MEDIA_FEATURE_NAMES.flatMap(name => [`min-${name}`, `max-${name}`]),
  ...DISCRETE_MEDIA_FEATURE_NAMES
]);
const MEDIA_FEATURE_ALLOWED_KEYWORDS = new Map<string, ReadonlySet<string>>([
  ['any-hover', new Set(['hover', 'none'])],
  ['any-pointer', new Set(['coarse', 'fine', 'none'])],
  ['color-gamut', new Set(['p3', 'rec2020', 'srgb'])],
  ['display-mode', new Set(['browser', 'fullscreen', 'minimal-ui', 'picture-in-picture', 'standalone'])],
  ['dynamic-range', new Set(['high', 'standard'])],
  ['environment-blending', new Set(['additive', 'opaque', 'subtractive'])],
  ['forced-colors', new Set(['active', 'none'])],
  ['hover', new Set(['hover', 'none'])],
  ['inverted-colors', new Set(['inverted', 'none'])],
  ['nav-controls', new Set(['back', 'none'])],
  ['orientation', new Set(['landscape', 'portrait'])],
  ['overflow-block', new Set(['none', 'paged', 'scroll'])],
  ['overflow-inline', new Set(['none', 'scroll'])],
  ['pointer', new Set(['coarse', 'fine', 'none'])],
  ['prefers-color-scheme', new Set(['dark', 'light'])],
  ['prefers-contrast', new Set(['custom', 'less', 'more', 'no-preference'])],
  ['prefers-reduced-data', new Set(['no-preference', 'reduce'])],
  ['prefers-reduced-motion', new Set(['no-preference', 'reduce'])],
  ['prefers-reduced-transparency', new Set(['no-preference', 'reduce'])],
  ['resolution', new Set(['infinite'])],
  ['scan', new Set(['interlace', 'progressive'])],
  ['scripting', new Set(['enabled', 'initial-only', 'none'])],
  ['update', new Set(['fast', 'none', 'slow'])],
  ['video-color-gamut', new Set(['p3', 'rec2020', 'srgb'])],
  ['video-dynamic-range', new Set(['high', 'standard'])]
]);
const MEDIA_FEATURE_ALLOWED_TYPES = new Map<string, ReadonlySet<string>>([
  ['aspect-ratio', new Set(['ratio'])],
  ['color', new Set(['integer'])],
  ['color-index', new Set(['integer'])],
  ['device-aspect-ratio', new Set(['ratio'])],
  ['device-height', new Set(['length'])],
  ['device-width', new Set(['length'])],
  ['grid', new Set(['mq-boolean'])],
  ['height', new Set(['length'])],
  ['horizontal-viewport-segments', new Set(['integer'])],
  ['monochrome', new Set(['integer'])],
  ['resolution', new Set(['resolution'])],
  ['vertical-viewport-segments', new Set(['integer'])],
  ['width', new Set(['length'])]
]);
const DEPRECATED_HTML_TYPE_SELECTORS = [
  'acronym', 'applet', 'basefont', 'big', 'bgsound', 'blink', 'center',
  'content', 'dir', 'font', 'frame', 'frameset', 'isindex', 'keygen',
  'listing', 'marquee', 'menuitem', 'multicol', 'nextid', 'nobr', 'noembed',
  'noframes', 'plaintext', 'param', 'popup', 'rb', 'rtc', 'selectmenu',
  'shadow', 'spacer', 'strike', 'tt', 'xmp'
];
const EXPERIMENTAL_HTML_TYPE_SELECTORS = [
  'fencedframe', 'geolocation', 'install', 'listbox', 'model', 'portal',
  'selectedcontent', 'selectlist', 'usermedia'
];
const EXTRA_SVG_TYPE_SELECTORS = ['hatch', 'hatchpath', 'hatchPath'];
const htmlTagList = ownValue(htmlTags, 'default');
const mathmlTagList = ownValue(mathmlTagNames, 'mathmlTagNames');
const HTML_TYPE_SELECTOR_NAMES = [
  ...(Array.isArray(htmlTagList) ? htmlTagList : []),
  ...DEPRECATED_HTML_TYPE_SELECTORS,
  ...EXPERIMENTAL_HTML_TYPE_SELECTORS
].filter((name): name is string => typeof name === 'string' && name.length > 0).map(name => name.toLowerCase());
const SVG_TYPE_SELECTOR_NAMES = [
  ...(Array.isArray(svgTags) ? svgTags : []),
  ...EXTRA_SVG_TYPE_SELECTORS
].filter((name): name is string => typeof name === 'string' && name.length > 0);
const MATHML_TYPE_SELECTOR_NAMES = (Array.isArray(mathmlTagList) ? mathmlTagList : [])
  .filter((name): name is string => typeof name === 'string' && name.length > 0)
  .map(name => name.toLowerCase());
export const cssTypeSelectorNames: readonly string[] = Object.freeze([
  ...new Set([
    ...HTML_TYPE_SELECTOR_NAMES,
    ...SVG_TYPE_SELECTOR_NAMES,
    ...MATHML_TYPE_SELECTOR_NAMES
  ])
].sort((left, right) => left.localeCompare(right)));
const HTML_TYPE_SELECTOR_SET = new Set(HTML_TYPE_SELECTOR_NAMES);
const SVG_TYPE_SELECTOR_SET = new Set(SVG_TYPE_SELECTOR_NAMES);
const MATHML_TYPE_SELECTOR_SET = new Set(MATHML_TYPE_SELECTOR_NAMES);
const PSEUDO_CLASS_SET = new Set(
  arrayField(webCssData, 'pseudoClasses')
    .map(pseudo => stringField(pseudo, 'name')?.toLowerCase())
    .filter((name): name is string => typeof name === 'string' && name.length > 0)
);
const PSEUDO_ELEMENT_SET = new Set(
  arrayField(webCssData, 'pseudoElements')
    .map(pseudo => stringField(pseudo, 'name')?.toLowerCase())
    .filter((name): name is string => typeof name === 'string' && name.length > 0)
);

function baseMediaFeatureName(name: string): string {
  const lower = name.toLowerCase();
  if (lower.startsWith('min-')) {
    return lower.slice(4);
  }
  if (lower.startsWith('max-')) {
    return lower.slice(4);
  }
  return lower;
}

export function unprefixedIdentifier(name: string): string {
  if (name.startsWith('-webkit-')) {
    return name.slice(8);
  }
  if (name.startsWith('-moz-')) {
    return name.slice(5);
  }
  if (name.startsWith('-ms-')) {
    return name.slice(4);
  }
  if (name.startsWith('-o-')) {
    return name.slice(3);
  }
  return name;
}

function hasAllowedNumericResultType(types: ReadonlySet<string> | undefined): boolean {
  return types !== undefined
    && (
      types.has('integer')
      || types.has('length')
      || types.has('ratio')
      || types.has('resolution')
    );
}

function isKnownDimensionUnit(unit: string | undefined): boolean {
  if (unit === undefined) {
    return false;
  }
  const lower = unit.toLowerCase();
  return LENGTH_UNITS.has(lower)
    || ANGLE_UNITS.has(lower)
    || TIME_UNITS.has(lower)
    || FREQUENCY_UNITS.has(lower)
    || RESOLUTION_UNITS.has(lower);
}

/** What browsers take that the grammars do not have; `|` adds to one. */
const EXTRA_PROPERTY_SYNTAX = Object.fromEntries([
  ['cx', '| <number>'],
  ['cy', '| <number>'],
  ['position-visibility', '| anchors-visible'],
  ['r', '| <number>'],
  ['rx', '| <number>'],
  ['ry', '| <number>'],
  ['speak', '| none'],
  ['text-justify', '| distribute'],
  ['text-orientation', '| sideways-right'],
  ['x', '| <number>'],
  ['y', '| <number>']
]);

/** With more comma-separated layers than this the matcher can run out of steps, and prints that it did. */
const MAX_JUDGED_LAYERS = 5;

let lexer: Lexer | undefined;

/** CSS's own value grammars, with the newest specs' patches. Built on first use. */
function valueLexer(): Lexer {
  lexer ??= fork({ ...syntaxPatches.next, properties: { ...syntaxPatches.next.properties, ...EXTRA_PROPERTY_SYNTAX } }).lexer;
  return lexer;
}

/** A value only a browser can judge: an old-browser hack, a vendor's own keyword, or a function that can stand for any type. */
const UNJUDGED_VALUE = /\\\d|(?:^|[\s,(])-(?:apple|webkit|moz|ms|o|khtml)-|\b(?:attr|calc-size|cross-fade|env|if|inherit|sibling-count|sibling-index|var)\(/i;

interface ValueMatch {
  readonly known: boolean;

  /** Where in the value the first part that does not fit is. */
  readonly part?: { readonly start: number; readonly end: number };
}

/** Whether `raw` fits the grammar `match` looks up; undefined when that grammar or the value is not one we can judge. */
function valueMatch(raw: string, match: (tree: CssNode) => LexerMatchResult): ValueMatch | undefined {
  if (UNJUDGED_VALUE.test(raw) || raw.replace(/\([^()]*\)/g, '').split(',').length > MAX_JUDGED_LAYERS) {
    return undefined;
  }
  let tree: CssNode;
  try {
    tree = parse(raw, { context: 'value', positions: true });
  } catch {
    return undefined;
  }
  const { error } = match(tree);
  if (error === null) {
    return { known: true };
  }

  /* It gives up after a number of steps, which says nothing about the value. */
  if (!('mismatchOffset' in error) || error.rawMessage !== 'Mismatch') {
    return undefined;
  }
  let { start: { offset: start }, end: { offset: end } } = error.loc;

  /* What a stray separator separates says more than the separator. */
  const separator = /^[,/]\s*(?=\S)/.exec(raw.slice(start));
  if (separator !== null) {
    start += separator[0].length;
    end = raw.length;
  }
  const inCheckedFunction = /\b(?:linear-gradient\(\s*|(?:rgb|hsl)a?\([^)]*)$/i.test(raw.slice(0, start));
  if (start === end) {
    return { known: false };
  }
  return inCheckedFunction || hasOwnRule(raw.slice(start, end)) ? undefined : { known: false, part: { start, end } };
}

/** A colour, an unknown unit or function and a bare custom property each have a rule that says so. */
function hasOwnRule(part: string): boolean {
  const unit = /^[+-]?[\d.]+(?:e[+-]?\d+)?([a-z]+)$/i.exec(part)?.[1];
  const name = /^([\w-]+)\(/.exec(part)?.[1];
  return part.startsWith('#')
    || part.startsWith('--')
    || /^(?:rgb|hsl)a?\(/i.test(part)
    || (unit !== undefined && !isKnownDimensionUnit(unit))
    || (name !== undefined && !CSS_FUNCTION_SET.has(name.toLowerCase()));
}

/** Stylesheets repeat themselves: a file's values are mostly ones already judged. */
const propertyValueMatches = new Map<string, ValueMatch | undefined>();
function propertyValueMatch(name: string, raw: string): ValueMatch | undefined {
  if (/^-\w+-/.test(name)) {
    return undefined;
  }
  const key = `${name}:${raw}`;
  if (!propertyValueMatches.has(key)) {
    if (propertyValueMatches.size >= 10_000) {
      propertyValueMatches.clear();
    }
    propertyValueMatches.set(key, valueMatch(raw, tree => valueLexer().matchProperty(name, tree)));
  }
  return propertyValueMatches.get(key);
}

export const defaultCssDiagnosticMetadata: CssDiagnosticMetadata = {
  isKnownProperty(name) {
    const lower = name.toLowerCase();
    return CSS_PROPERTY_SET.has(lower) || WEB_PROPERTY_SET.has(lower);
  },
  cssPropertyStatus(name) {
    return CSS_PROPERTY_STATUS.get(name.toLowerCase());
  },
  isKnownPropertyValue(name, value) {
    return propertyValueMatch(name, value.raw)?.known;
  },
  unknownPropertyValuePart(name, value) {
    return propertyValueMatch(name, value.raw)?.part;
  },
  isKnownAtRule(name) {
    const lower = name.startsWith('@') ? name.toLowerCase() : `@${name.toLowerCase()}`;
    return AT_RULE_SET.has(lower);
  },
  isKnownAtRuleDescriptor(atRuleName, descriptorName) {
    const lowerAtRule = atRuleName.startsWith('@') ? atRuleName.toLowerCase() : `@${atRuleName.toLowerCase()}`;
    const descriptors = AT_RULE_DESCRIPTOR_SET.get(lowerAtRule);
    return descriptors?.has(descriptorName.toLowerCase());
  },
  isKnownAtRuleDescriptorValue(atRuleName, descriptorName, value) {
    return valueMatch(value.raw, tree => valueLexer().matchAtruleDescriptor(atRuleName.replace(/^@/, ''), descriptorName, tree))?.known;
  },
  isKnownFunction(name) {
    return CSS_FUNCTION_SET.has(name.toLowerCase());
  },
  isKnownMediaFeatureName(name) {
    return MEDIA_FEATURE_NAME_SET.has(name.toLowerCase());
  },
  isKnownMediaFeatureValue(name, value) {
    const featureName = baseMediaFeatureName(name);
    if (!MEDIA_FEATURE_NAME_SET.has(name.toLowerCase()) && !MEDIA_FEATURE_NAME_SET.has(featureName)) {
      return undefined;
    }
    const keywords = MEDIA_FEATURE_ALLOWED_KEYWORDS.get(featureName);
    const types = MEDIA_FEATURE_ALLOWED_TYPES.get(featureName);
    if (value.kind === 'unknown') {
      return undefined;
    }
    if (value.kind === 'keyword') {
      return keywords?.has(unprefixedIdentifier(value.normalized)) ?? false;
    }
    if (value.kind === 'integer') {
      const numberValue = value.numericValue;
      return types?.has('integer') === true
        || types?.has('ratio') === true
        || (numberValue === 0 && (types?.has('length') === true || types?.has('resolution') === true || types?.has('mq-boolean') === true))
        || (numberValue === 1 && types?.has('mq-boolean') === true);
    }
    if (value.kind === 'number') {
      return types?.has('ratio') === true
        || (value.numericValue === 0 && (types?.has('length') === true || types?.has('resolution') === true));
    }
    if (value.kind === 'dimension') {
      const unit = value.unit;
      return unit !== undefined
        && (
          (types?.has('length') === true && LENGTH_UNITS.has(unit))
          || (types?.has('resolution') === true && RESOLUTION_UNITS.has(unit))
        );
    }
    if (value.kind === 'percentage') {
      return false;
    }
    if (value.kind === 'ratio') {
      return types?.has('ratio') === true;
    }
    if (value.kind === 'function') {
      const functionName = value.functionName;
      if (functionName === 'env') {
        return true;
      }
      return functionName !== undefined
        && CSS_MATH_FUNCTIONS.has(functionName)
        && hasAllowedNumericResultType(types);
    }
    return undefined;
  },
  isKnownPseudoClass(name) {
    const lower = name.startsWith(':') ? name.toLowerCase() : `:${name.toLowerCase()}`;
    return PSEUDO_CLASS_SET.has(lower);
  },
  isKnownPseudoElement(name) {
    const lower = name.startsWith('::') ? name.toLowerCase() : `::${name.replace(/^:/, '').toLowerCase()}`;
    return PSEUDO_ELEMENT_SET.has(lower);
  },
  isKnownTypeSelector(name) {
    return HTML_TYPE_SELECTOR_SET.has(name.toLowerCase())
      || SVG_TYPE_SELECTOR_SET.has(name)
      || MATHML_TYPE_SELECTOR_SET.has(name.toLowerCase());
  }
};
