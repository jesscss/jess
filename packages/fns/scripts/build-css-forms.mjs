/**
 * Parses `src/less/css-forms.jess` once and writes the parse tree as
 * `src/less/css-forms.generated.ts`, constructor-built, so the package ships the
 * tree and no parser, and the same forms as JavaScript over known values as
 * `src/less/css-forms.known.generated.ts`, which a page computes with.
 * `pnpm build:forms` writes both; a test keeps them fresh.
 *
 * The forms are the CSS forms of Less's colour and math built-ins
 * (docs/design/CSS-NATIVE-BUILTINS.md §3.3). `$amount` is a number on the
 * channel's scale (css-color-5 §4.4); a `-deferred` form takes what only the
 * browser knows, a colour's amount as a percentage (Q2), Less's decimal places
 * as `pow(10, -1 * clamp(0, round(to-zero, $places, 1), 292))`, the places the
 * compile reads (`round.ts` `places`). `$step` and `$one` are 1 in the unit of a known
 * `$value`, and a number otherwise (Q3).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { IMPORTS, knownForm } from './known-css-forms.mjs';

const FACTORIES = ['anonymousMixin', 'block', 'callArg', 'decl', 'dimension', 'funcCall', 'keyword', 'list', 'operation', 'variableReference'];

const pure = code => code.replace(new RegExp(`\\b(${FACTORIES.join('|')})\\(`, 'g'), '/* @__PURE__ */$1(');

const text = value => JSON.stringify(value).replaceAll('"', '\'');

function slot(value) {
  return Array.isArray(value) ? `[${value.map(slot).join(', ')}]` : node(value);
}

function node(value) {
  switch (value.type) {
    case 'Keyword':
      return `keyword(${text(value.raw)})`;
    case 'Dimension':
      return `dimension(${value.number}, ${text(value.unit)}, ${text(value.raw)})`;
    case 'Lookup':
      return `variableReference(${text(value.name)}, ${text(value.scope)})`;
    case 'List':
      return `list([${value.value.map(slot).join(', ')}], ${text(value.sep)})`;
    case 'Block':
      return `block(${slot(value.value)})`;
    case 'Operation':
      return `operation(${text(value.operator)}, ${node(value.left)}, ${node(value.right)}, ${value.inMathFunction}, ${value.mathOutsideParens})`;
    case 'FunctionCall':
      return `funcCall(${text(value.name)}, [${value.args.map(arg => `callArg(${slot(arg.value)})`).join(', ')}], ${value.modern})`;
    case 'Declaration':
      return `decl(${text(value.name)}, ${slot(value.value)})`;
    default:
      throw new Error(`A CSS form cannot hold a ${value.type}`);
  }
}

const camel = name => name.replace(/-(\w)/g, (_, letter) => letter.toUpperCase());

const formsOf = (parse, source) => parse(source).rules.filter(rule => rule.type === 'VariableDeclaration');

/** The module for `source`, parsed by `parse`. */
export function generate(parse, source) {
  const lines = formsOf(parse, source).map(({ name, value }) => {
    if (value.rules.length !== 1) {
      throw new Error(`The CSS form ${name} must be one \`result:\`; evalForm walks no body`);
    }
    const params = value.params.map(param => `{ name: ${text(param.name)} }`).join(', ');

    /* Every factory call pure: a bundler drops only the call it was told of, and keeps its arguments' calls. */
    return `export const ${camel(name)} = ${pure(`anonymousMixin([${value.rules.map(node).join(', ')}], [${params}])`)};`;
  });
  const factories = FACTORIES.filter(name => lines.some(line => line.includes(`${name}(`)));
  return `// Generated from css-forms.jess by scripts/build-css-forms.mjs. Do not edit.\nimport { ${factories.join(', ')} } from '@jesscss/core/ast';\n\n${lines.join('\n')}\n`;
}

/** The module of the forms of `source` as a page computes them over known values. */
export function generateKnown(parse, source) {
  const lines = formsOf(parse, source).map(({ name, value }) => `export const ${camel(name)} = ${knownForm(value.rules[0].value, value.params)};`);
  const used = IMPORTS.filter(name => lines.some(line => line.includes(name)));
  return `// Generated from css-forms.jess by scripts/build-css-forms.mjs. Do not edit.\nimport { ${used.join(', ')} } from '@jesscss/core/known-form';\n\n${lines.join('\n')}\n`;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const { parse } = await import('../../syntax/jess/jess-parser/lib/index.js');
  const source = readFileSync(new URL('../src/less/css-forms.jess', import.meta.url), 'utf8');
  writeFileSync(new URL('../src/less/css-forms.generated.ts', import.meta.url), generate(parse, source));
  writeFileSync(new URL('../src/less/css-forms.known.generated.ts', import.meta.url), generateKnown(parse, source));
}
