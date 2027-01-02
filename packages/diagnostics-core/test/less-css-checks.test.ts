import { describe, expect, it } from 'vitest';
import { collectTolerantDiagnostics, LINT_CODES } from '../src/index.js';

const found = (source: string, language: 'css' | 'less' = 'less') =>
  collectTolerantDiagnostics({ source, language }).diagnostics.map(({ code, start, end }) => [code, source.slice(start, end)]);
const codes = (source: string, language: 'css' | 'less' = 'less') => found(source, language).map(([code]) => code);

describe('what plain CSS gets wrong is reported in a .less file too', () => {
  it.each([
    ['.a { top: 1px; left: 0; top: 2px; }', LINT_CODES.duplicateProperties, 'top: 2px'],
    ['.a { padding-top: 1px; padding: 2px; }', LINT_CODES.shorthandPropertyOverrides, 'padding'],
    ['.a:hovr { top: 1px; }', LINT_CODES.unknownPseudoClasses, ':hovr'],
    ['.a::befor { top: 1px; }', LINT_CODES.unknownPseudoElements, '::befor'],
    ['buton:hover > .a { top: 1px; }', LINT_CODES.unknownTypeSelectors, 'buton'],
    ['.a { top: 1px; } .b { top: 1px; } .a { left: 0; }', LINT_CODES.duplicateSelectors, '.a'],
    ['.a, .b, .a { top: 1px; }', LINT_CODES.duplicateSelectors, '.a'],
    ['.a { border-width: none !important; }', LINT_CODES.unknownPropertyValues, 'none'],
    ['.a { width: clac(1px); }', LINT_CODES.unknownFunctions, 'clac('],
    ['.a { background: linear-gradient(top, red, blue); }', LINT_CODES.linearGradientNonstandardDirection, 'top'],
    ['@media (min-widht: 1px) { .a { top: 1px; } }', LINT_CODES.unknownMediaFeatureNames, 'min-widht'],
    ['@keyframes k { from { top: 0 !important; } }', LINT_CODES.keyframeDeclarationNoImportant, '0 !important'],
    ['.a { -webkit-transform: none; }', LINT_CODES.vendorPrefix, '-webkit-transform'],
    ['.a { color: var(brand); }', 'parse/syntax-error', 'brand'],
    ['.a { transform: rotate(45); }', LINT_CODES.unknownPropertyValues, '45'],
    ['.a { width: min(1px, 2s); }', LINT_CODES.incompatibleMathFunctionUnits, '2s'],
    ['@property --x { syntax: "<color>"; inherits: false; }', LINT_CODES.invalidTypedCustomPropertyRegistration, '@property']
  ])('%s', (source, code, text) => {
    expect(found(source)).toContainEqual([code, text]);
  });
});

it('reports a syntax error that stops the parser inside a rule', () => {
  const at = (source: string) => collectTolerantDiagnostics({ source, language: 'css' }).diagnostics.map(({ message, line, column }) => [message, line, column]);

  expect(at('.a {\n  width: calc(1px+2px);\n}')).toEqual([['Expected a space on each side of "+"', 2, 18]]);
  expect(at('.a {\n  color: var(brand);\n}')).toEqual([['Expected a custom property name, which starts with "--"', 2, 14]]);
  expect(at('.a {\n  color: rgb(1 2 3;\n}')).toEqual([['Unexpected syntax', 3, 1]]);
});
