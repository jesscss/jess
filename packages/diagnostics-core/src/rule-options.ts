/*
 * A lint rule's own options (a naming pattern, a notation, a maximum
 * specificity), read and applied the same way for `lint.rules` and for the
 * editor's settings.
 */
import { LINT_CODES } from './tolerant-cst.js';
import type { SourceDiagnostic } from './types.js';

export type SpecificityTuple = readonly [number, number, number];

export interface DiagnosticOptions {
  readonly notation?: string;
  readonly pattern?: RegExp;
  readonly maxSpecificity?: SpecificityTuple;
}

/** A `pattern` option, a RegExp or its source; `undefined` when it is neither, or is not a valid source. */
export function parsePatternOption(value: unknown): RegExp | undefined {
  if (value instanceof RegExp) {
    return value;
  }
  if (typeof value === 'string') {
    try {
      return new RegExp(value);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** A specificity written `a,b,c`. */
export function parseSpecificity(value: unknown): SpecificityTuple | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const parts = value.split(',');
  if (parts.length !== 3) {
    return undefined;
  }
  const numbers = parts.map(part => Number(part.trim()));
  return numbers.every(number => Number.isInteger(number) && number >= 0)
    ? [numbers[0]!, numbers[1]!, numbers[2]!]
    : undefined;
}

export function hasQualifier(diagnostic: { readonly qualifiers?: readonly string[] }, value: string): boolean {
  return diagnostic.qualifiers?.includes(value) === true;
}

function patternTarget(diagnostic: SourceDiagnostic, source: string): string | null {
  const raw = source.slice(diagnostic.start, diagnostic.end);
  if (diagnostic.code === LINT_CODES.selectorClassPattern) {
    return raw.startsWith('.') ? raw.slice(1) : raw;
  }
  if (
    diagnostic.code === LINT_CODES.customPropertyPattern
    || diagnostic.code === LINT_CODES.keyframesNamePattern
  ) {
    return raw;
  }
  return null;
}

function isAngleNotation(value: string): boolean {
  const lower = value.toLowerCase();
  return lower.endsWith('deg')
    || lower.endsWith('grad')
    || lower.endsWith('rad')
    || lower.endsWith('turn');
}

function specificityFromDiagnostic(diagnostic: SourceDiagnostic): SpecificityTuple | undefined {
  for (const qualifier of diagnostic.qualifiers ?? []) {
    if (qualifier.startsWith('specificity:')) {
      return parseSpecificity(qualifier.slice('specificity:'.length));
    }
  }
  return undefined;
}

function specificityAllowed(actual: SpecificityTuple, max: SpecificityTuple): boolean {
  return actual[0] < max[0]
    || (actual[0] === max[0] && (
      actual[1] < max[1]
      || (actual[1] === max[1] && actual[2] <= max[2])
    ));
}

/**
 * Whether a rule's options leave the diagnostic out: what it reports is within
 * them, or the rule needs an option it was not given.
 */
export function suppressedByOptions(diagnostic: SourceDiagnostic, source: string, options: DiagnosticOptions | undefined): boolean {
  if (diagnostic.code === LINT_CODES.selectorMaxSpecificity) {
    const actual = specificityFromDiagnostic(diagnostic);
    const max = options?.maxSpecificity;
    return actual === undefined || max === undefined || specificityAllowed(actual, max);
  }
  const target = patternTarget(diagnostic, source);
  if (target !== null) {
    const pattern = options?.pattern;
    if (pattern === undefined) {
      return true;
    }
    pattern.lastIndex = 0;
    return pattern.test(target);
  }
  const notation = options?.notation;
  const written = source.slice(diagnostic.start, diagnostic.end);
  switch (diagnostic.code) {
    case LINT_CODES.colorFunctionNotation:
      return notation !== 'modern';
    case LINT_CODES.alphaValueNotation:
      return notation === 'percentage'
        ? written.endsWith('%')
        : notation !== 'number' || !written.endsWith('%');
    case LINT_CODES.hueDegreeNotation:
      return notation === 'angle'
        ? isAngleNotation(written)
        : notation !== 'number' || !isAngleNotation(written);
    default:
      return false;
  }
}
