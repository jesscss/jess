import type { DiagnosticDisplay } from '../warnings.js';

export type Phase =
  | 'parse'
  | 'resolve'
  | 'import'
  | 'eval'
  | 'extend'
  | 'lint'
  | 'plugin';
export type Severity = 'error' | 'warn';

export type JessErrorCode =
  | 'parse/unexpected-token'
  | 'parse/unterminated-string'
  | 'parse/unexpected-syntax'
  | 'parse/syntax-error'
  | 'parse/invalid-value'
  | 'parse/dynamic-charset'
  | 'parse/unsupported-bare-variable-interpolation'
  | 'parse/unsupported-variable-name'
  | 'parse/deprecated-syntax'
  | 'parse/unsupported-mixin-name'
  | 'parse/unparenthesized-mixin-guard'
  | 'parse/leading-separator-value'
  | 'parse/at-root-placement'
  | 'parse/invalid-rule-prelude'
  | 'parse/return-placement'
  | 'parse/uncalled-mixin-reference'
  | 'parse/important-on-mixin-reference'
  | 'parse/import-postlude-on-compile-time-import'
  | 'parse/source-import-css-syntax'
  | 'parse/invalid-mixin-argument'
  | 'parse/ambiguous-not'
  | 'parse/unresolved-prelude-interpolation'
  | 'parse/expose-declaration'
  | 'parse/malformed-expose'
  | 'parse/condition-keyword-case'
  | 'parse/condition-operator'
  | 'parse/selector-capture-argument'
  | 'parse/arithmetic-outside-expression'
  | 'parse/deprecated-if-function'
  | 'resolve/name-not-found'
  | 'resolve/ambiguous-member'
  | 'resolve/namespace-shadowed'
  | 'import/circular-compose'
  | 'compose/not-top-level'
  | 'compose/name-taken'
  | 'import/cycle'
  | 'import/not-found'
  | 'import/load-failed'
  | 'eval/bad-call-arity'
  | 'eval/type-mismatch'
  | 'eval/invalid-function'
  | 'eval/ambiguous-default'
  | 'eval/invalid-statement'
  | 'eval/module-config-rejected'
  | 'eval/property-in-root'
  | 'eval/ruleset-argument-with-rules'
  | 'eval/guarded-selector-list'
  | 'eval/ruleset-on-property'
  | 'eval/uncalled-mixin-reference'
  | 'eval/async-in-sync-position'
  | 'eval/expose-not-a-value'
  | 'eval/expose-not-top-level'
  | 'eval/expose-not-declared'
  | 'eval/expose-conflict'
  | 'eval/expose-key-conflict'
  | 'eval/expose-unit-conflict'
  | 'eval/expose-reassigned'
  | 'eval/loop-iteration-limit'
  | 'eval/mixin-recursion-limit'
  | 'eval/scss-debug'
  | 'eval/scss-warn'
  | 'eval/scss-error'
  | 'eval/invalid-unit-arithmetic'
  | 'eval/division-by-zero'
  | 'eval/unexpressible-unit'
  | 'eval/unresolved-builtin'
  | 'eval/url-option-skipped'
  | 'parse/variable-as-text'
  | 'eval/charset-not-utf8'
  | 'css/nested-import'
  | 'eval/parent-not-joined'
  | 'eval/incomparable-operands'
  | 'eval/empty-operand'
  | 'eval/empty-list-value'
  | 'eval/invalid-operand'
  | 'eval/unit-conversion'
  | 'extend/protected-boundary'
  | 'extend/not-found'
  | 'extend/not-accessible'
  | 'plugin/unsupported-feature'
  | 'plugin/invalid-option'
  | 'plugin/invalid-result'
  | 'plugin/function-threw'
  | 'plugin/load-failed'
  | 'plugin/log'
  | 'eval/deprecated'
  | 'resolve/unused-variable'
  | 'selector/duplicate'
  | 'selector/parentless-ampersand'
  | 'selector/parentless-ampersand-combinators'
  | 'selector/comma-list-interpolation'
  | 'css/glued-condition-keyword'
  | 'css/forgiving-selector-item'
  | 'css/legacy-ie-syntax'
  | 'css/invalid-value-punctuation'
  | 'css/invalid-supports-condition';

/**
 * Template record for codes. Keep these short and actionable.
 * Use `${placeholders}` for meta fields.
 */
type Template = { summary: string; reason: string; fix: string };

/**
 * The text of `parse/leading-separator-value` (ledger P33): a value led by a
 * `/` or `*` with nothing on its left, in every dialect that reads one.
 */
export function leadingSeparatorValueText(operator: string): Template {
  return operator === '/'
    ? {
        summary: 'A value cannot start with "/".',
        reason: 'A slash separates two values, so it needs a value before it. A path is a value only inside url() or a string.',
        fix: 'Write the path as url(/path) or as a string.'
      }
    : {
        summary: `A value cannot start with "${operator}".`,
        reason: `A \`${operator}\` goes between two values, so it needs a value before it.`,
        fix: 'Write the value it goes after, or remove it.'
      };
}

const TEMPLATES = new Map<JessErrorCode, Template>([
  // Parse/Lex
  [
    'parse/unexpected-token',
    {
      summary: 'Unexpected token',
      reason: 'Token "${token}" is not valid here.',
      fix: 'Check for a missing quote/comma or wrong operator.'
    }
  ],
  [
    'parse/unterminated-string',
    {
      summary: 'Unterminated string',
      reason: 'Missing closing quote.',
      fix: 'Close the string, e.g. url("hero.jpg").'
    }
  ],
  [
    'parse/unexpected-syntax',
    {
      summary: 'Unexpected syntax',
      reason: 'Expected ${expected}, got ${got}.',
      fix: 'Add the expected token or remove the unexpected one.'
    }
  ],
  [
    'parse/syntax-error',
    {
      summary: 'Syntax error',
      reason: '${message}',
      fix: 'Check surrounding tokens near this location.'
    }
  ],
  [
    'parse/invalid-value',
    {
      summary: 'Invalid value',
      reason: '${dialect} expected a value here, but this token cannot start one.',
      fix: 'Rewrite this position as a valid value or move the syntax into a statement position.'
    }
  ],
  [
    'parse/dynamic-charset',
    {
      summary: 'Dynamic @charset is not valid',
      reason: 'Interpolation is not valid inside the CSS @charset token.',
      fix: 'Use a static declaration such as @charset "UTF-8";'
    }
  ],
  [
    'parse/unsupported-bare-variable-interpolation',
    {
      summary: 'Bare variable interpolation is not valid here',
      reason:
        'Bare @variable references are values; syntax and prelude interpolation must use @{variable}.',
      fix: 'Wrap the variable name in interpolation braces, for example @{name}.'
    }
  ],
  [
    'parse/deprecated-syntax',
    {
      summary: 'Deprecated syntax',
      reason: '${what} is deprecated and will be removed in a future version.',
      fix: '${fix}'
    }
  ],
  [
    'parse/unsupported-variable-name',
    {
      summary: 'Unsupported Less variable name',
      reason: 'A variable name cannot be a lone dash, and one in `@expose` cannot start with a digit.',
      fix: 'Rename the variable to a descriptive name and update its references.'
    }
  ],
  [
    'parse/unsupported-mixin-name',
    {
      summary: 'Unsupported Less mixin name',
      reason: 'A mixin, class or id name cannot be just a dash or start with a number.',
      fix: 'Rename it to start with a letter, for example `.mixin()`.'
    }
  ],
  [
    'parse/unparenthesized-mixin-guard',
    {
      summary: 'Less mixin guard conditions must be parenthesized',
      reason: 'Top-level Less mixin guards require each condition after when to be wrapped in parentheses.',
      fix: 'Wrap the guard condition, for example: when (default()).'
    }
  ],
  ['parse/leading-separator-value', leadingSeparatorValueText('/')],
  [
    'parse/invalid-rule-prelude',
    {
      summary: 'This rule\'s prelude is not a selector',
      reason: 'A block makes this a rule, and no selector reads what comes before it, so a browser drops the rule.',
      fix: 'Write a selector. If a declaration comes first, end it with `;`.'
    }
  ],
  [
    'parse/arithmetic-outside-expression',
    {
      summary: '`*` multiplies only inside $( … ).',
      reason: 'A .jess value computes only inside $( … ), so outside it this `*` would be written as it is, not multiplied.',
      fix: 'Write the operation inside $( … ), for example $(2 * 3).'
    }
  ],
  [
    'parse/uncalled-mixin-reference',
    {
      summary: 'A mixin reference is not a value',
      reason: 'In a value, a mixin reference must be called or looked up; on its own it has no value.',
      fix: 'Call the mixin, for example .mixin(), or escape the text, for example ~".mixin".'
    }
  ],
  [
    'parse/important-on-mixin-reference',
    {
      summary: 'A mixin reference cannot carry !important.',
      reason: 'A mixin reference names a mixin without calling it, so it has no declarations for !important to mark.',
      fix: 'Remove !important, or call the mixin: .mixin() !important.'
    }
  ],
  [
    'parse/deprecated-if-function',
    {
      summary: 'Sass\'s if($condition, $if-true, $if-false) is deprecated in favor of CSS if()',
      reason: 'Dart Sass deprecates its if() function (deprecation "if-function"): CSS if() (css-values-5 §8.3) takes its place, with a sass() condition for one decided when the stylesheet compiles.',
      fix: 'Write if(sass($condition): $if-true; else: $if-false).'
    }
  ],
  [
    'parse/import-postlude-on-compile-time-import',
    {
      summary: 'An @import condition cannot apply to the stylesheet it loads',
      reason: 'The conditions after the @import are out of order, or the language takes none on an import it loads.',
      fix: 'Write layer, then supports(), then the media query, or wrap the import in explicit blocks.'
    }
  ],
  [
    'parse/source-import-css-syntax',
    {
      summary: '@-import cannot carry a media, supports or layer condition without (css)',
      reason: '@-import has Less import semantics, so a CSS import condition needs the (css) option.',
      fix: 'Remove the media, supports or layer condition, or add (css) to emit a CSS @import.'
    }
  ],
  [
    'parse/invalid-mixin-argument',
    {
      summary: 'Invalid mixin argument',
      reason: 'This item cannot be an argument or parameter of a mixin in this position.',
      fix: 'Rewrite the argument as a value, or separate it with ";".'
    }
  ],
  [
    'parse/condition-operator',
    {
      summary: 'An operator Less does not have in a condition',
      reason: 'A Less condition compares with `=`, `<`, `>`, `<=` and `>=`, and joins conditions with `and`, `or` and `not`.',
      fix: 'Write `=` for `==`, `not (@a = 1)` for `!=`, `and` for `&&` and `or` for `||`.'
    }
  ],
  [
    'parse/condition-keyword-case',
    {
      summary: 'Less condition keyword not lowercase',
      reason: 'A Less condition (a mixin guard, if() or boolean()) reads lowercase and, or and not; a CSS condition reads them in any case.',
      fix: 'Write the keyword in lowercase.'
    }
  ],
  [
    'parse/selector-capture-argument',
    {
      summary: 'selector() takes a selector list',
      reason: 'In a value, selector() captures a selector list, the argument :is() takes, and this argument is not one.',
      fix: 'Write a selector list, for example selector(.a, .b > .c).'
    }
  ],
  [
    'parse/expose-declaration',
    {
      summary: '${keyword} names variables; it does not declare one',
      reason: '${keyword} lists the names of variables declared on their own, without their ${sigil}.',
      fix: 'Declare the variable, then expose it by name: ${sigil}${name}: …; ${keyword} ${name};'
    }
  ],
  [
    'parse/malformed-expose',
    {
      summary: '${keyword} takes a comma-separated list of variable names',
      reason: '${keyword} is followed by one or more variable names without their ${sigil}, separated by commas, and ends at a semicolon.',
      fix: 'Write the names it exposes, for example: ${keyword} brand, gap;'
    }
  ],
  [
    'parse/return-placement',
    {
      summary: '`@return` is outside a place a function can read it',
      reason: 'A function yields a `@return` written directly in its body or in an `@if`/`@else` branch of it. Anywhere else, there is no value to yield and nothing for the compiler to write.',
      fix: 'Write the `@return` directly in the function body or an `@if`/`@else` branch: assign in the loop, and return after it.'
    }
  ],
  [
    'parse/unresolved-prelude-interpolation',
    {
      summary: 'This `@{…}` cannot be resolved in an at-rule prelude that opens with a group.',
      reason: 'In the parenthesized group right after an at-rule\'s name, a `@{…}` does not resolve.',
      fix: 'Write the `@{…}` on its own in the prelude, or put it in a variable that holds the whole prelude.'
    }
  ],
  [
    'parse/ambiguous-not',
    {
      summary: '`not` before a compared operand',
      reason: '`not` negates the condition or group right after it, so a comparison after a bare operand leaves open what it negates.',
      fix: 'Group what `not` negates, for example: not (1 > 2).'
    }
  ],

  // Resolve/Import
  [
    'resolve/name-not-found',
    {
      summary: 'Name not found',
      reason: '"${symbol}" is undefined in ${where}.',
      fix: '${fix}'
    }
  ],
  [
    'resolve/ambiguous-member',
    {
      summary: 'Ambiguous member',
      reason: 'Member "${symbol}" names both a variable and a property here, so the read has two candidates.',
      fix: 'Rename the variable or the property so that "${symbol}" names one of them.'
    }
  ],
  [
    'resolve/namespace-shadowed',
    {
      summary: 'Module hidden by a local variable',
      reason: 'Local `${local}` hides the module `${name}` (bound at ${at}), so this read looks in the local value.',
      fix: 'Rename the local variable, or bind the module under another name with `as`.'
    }
  ],
  [
    'import/circular-compose',
    {
      summary: 'Circular @-compose detected',
      reason: '${chain}',
      fix: 'Break the cycle (extract shared bits and compose that).'
    }
  ],
  [
    'compose/not-top-level',
    {
      summary: '${keyword} is only allowed at the top level of a stylesheet',
      reason: 'It is written inside a ruleset, at-rule, mixin, guard or loop body, or in a file imported into one; a module is composed by the stylesheet, at its top level.',
      fix: 'Move it to the top level of the stylesheet, or use ${importKeyword} to bring the sheet into this block. If its file is imported into a block, import that file at the top level.'
    }
  ],
  [
    'compose/name-taken',
    {
      summary: 'Two modules are named "${name}"',
      reason: '"${path}" would be read as `${name}`, and "${first}" already is, so only one of them could be read.',
      fix: 'Give one of them another name with `as`. In Less, `@use` has no `as`: rename that file.'
    }
  ],
  [
    'import/cycle',
    {
      summary: 'Import cycle',
      reason: '"${specifier}" is imported with (multiple) while an enclosing import is still placing it, so each copy would import another without end.',
      fix: 'Remove the (multiple) option, or the import that leads back to the sheet.'
    }
  ],
  [
    'import/not-found',
    {
      summary: 'Import not found',
      reason: 'Could not resolve "${specifier}" from "${from}".',
      fix: 'Check the import path, extension, and configured include paths.'
    }
  ],
  [
    'import/load-failed',
    {
      summary: 'Import "${specifier}" could not be loaded: ${reason}',
      reason: 'Loading the stylesheet import failed: ${reason}',
      fix: 'Check that the imported file can be read and parsed, or remove the import.'
    }
  ],

  // Eval
  [
    'eval/bad-call-arity',
    {
      summary: 'Bad call: wrong arity',
      reason: '${callee} expects ${expectedCount} args, got ${gotCount}.',
      fix: 'Add/remove arguments to match the signature.'
    }
  ],
  [
    'eval/type-mismatch',
    {
      summary: 'Type mismatch',
      reason: '${callee} expects ${expected}, got ${got}.',
      fix: 'Pass a ${expected}; convert or choose a compatible value.'
    }
  ],
  [
    'eval/expose-not-a-value',
    {
      summary: 'Exposed variable read where a page cannot follow it',
      reason: '${symbol} is exposed, so a CSS value that reads it becomes var(--${name}, …); here it is read ${where}.',
      fix: 'Read a variable that is not exposed here, or stop exposing ${symbol}.'
    }
  ],
  [
    'eval/expose-not-top-level',
    {
      summary: '${keyword} is only allowed at the top level of a stylesheet',
      reason: 'A ${keyword} is written inside a ruleset, at-rule, mixin, guard or loop body, or in a file imported into one; it publishes a variable of a stylesheet\'s top level.',
      fix: 'Move the ${keyword} to the top level of the stylesheet, or import the file at its top level.'
    }
  ],
  [
    'eval/expose-not-declared',
    {
      summary: '${keyword} names ${sigil}${name}, which is not visible at the top level of this file',
      reason: '${keyword} ${name} publishes the variable ${sigil}${name} a read at the top level of this file sees: one declared there, by a file it imports or by a mixin it calls there. A variable declared only in a nested block is not one.',
      fix: 'Declare ${sigil}${name} at the top level of this file, or remove ${name} from the ${keyword}.'
    }
  ],
  [
    'eval/expose-conflict',
    {
      summary: '${keyword} ${name} names a different ${sigil}${name} than ${otherKeyword} ${name} at ${other}',
      reason: 'An exposed variable is one custom property, --${name}, that the runtime sets; two expose lists may name it only if they name the same variable. These name separate ones, such as a composed module\'s own ${sigil}${name} and this file\'s.',
      fix: 'Expose only one of them, or rename one of the variables.'
    }
  ],
  [
    'eval/expose-key-conflict',
    {
      summary: '${keyword} ${name} and ${otherKeyword} ${other} at ${at} are both ${key} in JavaScript',
      reason: 'The runtime keys each exposed variable by its name with dash-case turned to camelCase (brand-color is brandColor), so ${name} and ${other} would be one key.',
      fix: 'Rename one of the variables, or expose only one of them.'
    }
  ],
  [
    'eval/expose-reassigned',
    {
      summary: '${sigil}${name} is exposed and assigned more than once; set() sets its value for every read',
      reason: 'An exposed variable is one variable, as an exported JavaScript `let` is: each assignment changes its value, and every read of it is var(--${name}), so the runtime\'s set() changes it for every read, before and after each assignment. Each read\'s fallback is the value it sees when the stylesheet compiles.',
      fix: 'Assign ${sigil}${name} once, or expose a separate variable for each value.'
    }
  ],
  [
    'eval/expose-unit-conflict',
    {
      summary: 'Exposed variable @${name} read with two units',
      reason: '@${name} is exposed and its value has no known unit, so the CSS function that reads it sets the unit it is given at run time: ${fn}() reads it as ${unit}, and ${other}() as ${otherUnit}. No value set at run time is both.',
      fix: 'Read @${name} in one unit, or expose a separate variable for each.'
    }
  ],
  [
    'eval/invalid-function',
    {
      summary: 'Invalid function call',
      reason: '"${name}" could not be evaluated: ${reason}',
      fix: 'Pass arguments accepted by the function, or use functionMode: \'preserve\' to retain the CSS call.'
    }
  ],
  [
    'eval/ambiguous-default',
    {
      summary: 'Ambiguous default() mixin guard',
      reason: 'More than one default() decision can match "${callee}".',
      fix: 'Make the default() guard select exactly one mixin definition.'
    }
  ],
  [
    'eval/invalid-statement',
    {
      summary: 'Value node is not valid as a statement',
      reason:
        '${what} is a value; it cannot stand on its own at the stylesheet root or in a declaration list — it was likely returned by a function/mixin, or is a call left as a plain CSS function call because no function by that name is in scope or it could not evaluate its arguments.',
      fix: 'Wrap it in a declaration (property: value), import or define the function so it evaluates, or return a valid statement node (ruleset, declaration, at-rule) or raw text.'
    }
  ],
  [
    'eval/module-config-rejected',
    {
      summary: 'Module configuration was rejected',
      reason: '${reason}',
      fix: 'Declare the variable as a configurable knob in the module, or remove it from the configuration block.'
    }
  ],
  [
    'eval/property-in-root',
    {
      summary:
        'Properties must be inside selector blocks. They cannot be in the root',
      reason:
        'The property "${what}" was evaluated at the root — most often a mixin or detached ruleset call that dropped its declarations into the top level.',
      fix: 'Put the property inside a selector block (e.g. call the mixin/detached ruleset from within a ruleset).'
    }
  ],
  [
    'eval/ruleset-argument-with-rules',
    {
      summary: 'A ruleset argument cannot be written out',
      reason:
        'A ruleset passed to a function is written out as its evaluated block, but this one holds ${what}, which has no one-line form inside a CSS value.',
      fix: 'Pass a ruleset of declarations, nested rules and at-rules, or call the ruleset in statement position (`@ruleset();`).'
    }
  ],
  [
    'eval/guarded-selector-list',
    {
      summary: 'Guarded selector lists are not supported',
      reason:
        'A when guard applies to ${count} selectors. Less guards are only allowed on a single CSS selector.',
      fix: 'Split the selector list into separate guarded rulesets.'
    }
  ],
  [
    'eval/ruleset-on-property',
    {
      summary: 'Rulesets cannot be evaluated on a property',
      reason:
        'The value of "${what}" evaluated to a detached ruleset; a detached ruleset can only be called (e.g. `@dr();` inside a block), not used as a property value.',
      fix: 'Call the detached ruleset in statement position instead of assigning it to a property.'
    }
  ],
  [
    'eval/uncalled-mixin-reference',
    {
      summary: 'A mixin is not a value',
      reason: '${name} writes out a mixin. Called or not, a mixin gives a set of rules, not a value.',
      fix: 'Look up one of its members to get a value, as in `@ref[name]` or `.mixin()[name]`, or call the mixin as a statement to write its rules.'
    }
  ],
  [
    'eval/loop-iteration-limit',
    {
      summary: 'Loop did not terminate',
      reason:
        'A $while condition was still true after ${limit} iterations, so the loop was stopped rather than run forever.',
      fix: 'Make the body change a value the condition reads, or rewrite the loop as a $for over a bounded range.'
    }
  ],
  [
    'eval/mixin-recursion-limit',
    {
      summary: 'Mixin recursion did not terminate',
      reason:
        'The mixin call ${name}() was still expanding itself when it reached the recursion limit (${limit} nested expansions, or the end of the call stack), so it was stopped rather than run forever.',
      fix: 'Give the recursive mixin a guard that stops matching once its argument reaches its end value.'
    }
  ],
  [
    'eval/invalid-unit-arithmetic',
    {
      summary: 'Invalid unit arithmetic',
      reason: '${reason}',
      fix: 'Use compatible units, cancel compound units before emission, or use unit() to normalize the value.'
    }
  ],

  /*
   * SCSS `@debug` / `@warn` / `@error`. The authored message IS the diagnostic,
   * so the summary is the evaluated message verbatim; the reason/fix name which
   * directive spoke it. `@debug`/`@warn` report and continue (warn channel);
   * `@error` halts (thrown as an error).
   */
  [
    'eval/scss-debug',
    {
      summary: '${message}',
      reason: 'Emitted by a Sass @debug directive.',
      fix: 'Remove the @debug once you are done inspecting the value.'
    }
  ],
  [
    'eval/scss-warn',
    {
      summary: '${message}',
      reason: 'Emitted by a Sass @warn directive.',
      fix: 'Address what the @warn reports, or remove the directive.'
    }
  ],
  [
    'eval/scss-error',
    {
      summary: '${message}',
      reason: 'Raised by a Sass @error directive.',
      fix: 'Satisfy the condition the @error guards, or remove the directive.'
    }
  ],
  [
    'eval/division-by-zero',
    {
      summary: 'Division by zero',
      reason: '${expr} divides by zero, so there is no quotient to emit.',
      fix: 'Divide by a non-zero value, or keep the slash as a separator by not dividing it (math: parens-division).'
    }
  ],
  [
    'eval/unresolved-builtin',
    {
      summary: 'Built-in left to the browser',
      reason:
        '${name}() did not compute at compile time. It printed ${printed}, so the output depends on browser support for that form.',
      fix: 'Pass values known at compile time, or leave this check off if the browsers you target support that form.'
    }
  ],
  [
    'eval/unexpressible-unit',
    {
      summary: 'Not a valid CSS unit',
      reason: 'The units combine into one that CSS does not have, so this was output as `${expr}`.',
      fix: 'Cancel the units, or drop one side\'s unit.'
    }
  ],
  [
    'eval/charset-not-utf8',
    {
      summary: '${charset} in ${file} is dropped: the output is UTF-8',
      reason: 'A stylesheet declares one encoding, read from its first bytes, and Jess writes its output as UTF-8, so a @charset naming another encoding would make every non-ASCII character read wrongly.',
      fix: 'Save ${file} as UTF-8 and remove its @charset, or change it to @charset "UTF-8".'
    }
  ],
  [
    'css/nested-import',
    {
      summary: 'Browsers ignore an @import inside a block',
      reason: 'CSS reads @import only at the top of a stylesheet. This one stays a CSS @import and is written inside a rule or at-rule, or in a file imported into one, so nothing loads.',
      fix: 'Write the @import at the top level of the main stylesheet, with any layer(), supports() or media query after its URL.'
    }
  ],
  [
    'eval/parent-not-joined',
    {
      summary: '`${written}` applies to the last part of its parent',
      reason: 'With `collapseNesting: ${setting}` (current), this matches `${matches}`.',
      fix: 'For `${joined}`, as in Less 4, write that selector or set `collapseNesting: \'concat\'`.'
    }
  ],
  [
    'eval/url-option-skipped',
    {
      summary: '${option} is not added to ${url}',
      reason: '${url} has an escaped body, which no URL option changes, so ${option} is not added to it.',
      fix: 'Write the URL as a quoted string, url("…"), to have ${option} added, or write it into the escaped string.'
    }
  ],
  [
    'parse/variable-as-text',
    {
      summary: '${what} is text, not a variable',
      reason: 'A custom property\'s value can be any text, so it is written as it is.',
      fix: '${fix}'
    }
  ],
  [
    'css/glued-condition-keyword',
    {
      summary: '`${keyword}(` is read by CSS as a function, so this condition never matches — write `${keyword} (` if you meant the keyword',
      reason: 'An identifier glued to "(" is one function token (CSS Syntax 3 §4.3.4), so `${keyword}(` is an unknown function, not the `${keyword}` keyword, and a condition holding it matches nothing (Media Queries 4 §3.2). It is written as authored.',
      fix: 'Write `${keyword} (`, with a space, if you meant the keyword.'
    }
  ],
  [
    'css/forgiving-selector-item',
    {
      summary: '${item} is not a selector; browsers ignore it here',
      reason: '`:is()` and `:where()` take a forgiving selector list (Selectors 4 §16.1): an item that is not a complex selector (an empty item, one that opens with a combinator, or one that is not selector syntax) is dropped and the others still match. It is written as authored.',
      fix: 'Remove it, or write the selector you meant.'
    }
  ],
  [
    'css/legacy-ie-syntax',
    {
      summary: 'Legacy IE syntax is not supported',
      reason: '`${what}` is legacy Internet Explorer syntax, which no other browser reads.',
      fix: '${fix}'
    }
  ],
  [
    'css/invalid-value-punctuation',
    {
      summary: '`${what}` is not valid in any CSS value',
      reason: 'CSS reads `${what}` as a delim token, and no CSS value accepts it, so a browser drops the declaration.',
      fix: '${fix}'
    }
  ],
  [
    'parse/at-root-placement',
    {
      summary: '`@at-root` is not supported',
      reason: '`@at-root` moves a rule out of its parent in the output, and the compiler has no way to write that yet. Writing the at-rule as it stands would give CSS that means something else.',
      fix: 'Write the rule at the top level, outside its parent.'
    }
  ],
  [
    'css/invalid-supports-condition',
    {
      summary: '`${what}` is not a supports condition',
      reason: '`@supports` takes one condition: parenthesized features and groups and functions such as `selector()`, joined by `and` or by `or` (not both), or one of them after `not` (css-conditional-3 §6). `${what}` stands where none of them can (`selector (a)` is the identifier `selector` and a group, not the `selector()` function), so a browser ignores the whole rule.',
      fix: 'Write a feature `(property: value)`, or a function with no space before its `(` (`selector(a)`); group a mix of `and` and `or` in parentheses.'
    }
  ],
  [
    'eval/empty-operand',
    {
      summary: 'Operation on an empty value',
      reason: '${reason}',
      fix: 'Operate on a value: a function that returns nothing (false, true or an empty result) can only stand as a statement.'
    }
  ],
  [
    'eval/empty-list-value',
    {
      summary: 'An empty list is not a CSS value',
      reason: '${reason}',
      fix: 'Write a value, or leave the declaration or argument out when the list is empty.'
    }
  ],
  [
    'eval/invalid-operand',
    {
      summary: 'Operation on an operand it is not defined on',
      reason: '${reason}',
      fix: 'Compute with numbers, lengths and colours, and write math the browser computes inside `calc()`. To build a string, interpolate: `"Elapsed: #{$t}"` in `.scss`, `"Elapsed: $($t)"` in `.jess`.'
    }
  ],
  [
    'eval/incomparable-operands',
    {
      summary: 'Incomparable operands',
      reason: '${reason}',
      fix: 'Compare values that share a ground — two numbers, two strings, or two colours — or test with = instead, which is false rather than an error when there is no ground.'
    }
  ],
  [
    'eval/unit-conversion',
    {
      summary: 'Cannot convert "${value}" to a color',
      reason: 'A dimension with a unit cannot be compared against a color.',
      fix: 'Drop the unit, or compare compatible types.'
    }
  ],

  // Extend
  [
    'extend/protected-boundary',
    {
      summary: 'Extend blocked by protected boundary',
      reason: '"${target}" is defined behind a protected compose boundary.',
      fix: 'Move "${target}" to a shared file or create a local shim.'
    }
  ],
  [
    'extend/not-found',
    {
      summary: 'Extend target "${target}" not found',
      reason:
        'No ruleset found matching "${target}" in accessible extend roots.',
      fix: 'Ensure "${target}" exists and is accessible from the current extend root.'
    }
  ],
  [
    'extend/not-accessible',
    {
      summary: 'Extend target "${target}" not accessible',
      reason:
        '"${target}" exists but is not accessible from the current extend root (blocked by at-rule or compose boundary).',
      fix: 'Move the extend or the target to a shared extend root, or use a different approach.'
    }
  ],

  // Plugin
  [
    'plugin/unsupported-feature',
    {
      summary: 'Plugin "${plugin}" uses ${feature}, which is not supported',
      reason: 'Plugin "${plugin}" uses ${feature}, which this compiler does not provide, so the plugin cannot be installed.',
      fix: '${replacement}'
    }
  ],
  [
    'plugin/invalid-option',
    {
      summary: 'The ${plugin} option ${option} must be ${allowed}; got ${value}',
      reason: 'The ${plugin} plugin has no ${option} value ${value}, so it would have to guess which mode was meant.',
      fix: 'Set ${option} to ${allowed}.'
    }
  ],

  // Warnings
  [
    'eval/deprecated',
    {
      summary: 'Deprecated feature',
      reason: '"${what}" is deprecated.',
      fix: 'Use "${use}" instead.'
    }
  ],
  [
    'resolve/unused-variable',
    {
      summary: 'Unused variable',
      reason: '"${symbol}" is declared but its value is never used.',
      fix: 'Remove it or prefix with "_" to silence.'
    }
  ],
  [
    'selector/duplicate',
    {
      summary: 'Duplicate selector',
      reason: 'Selector "${selector}" is defined multiple times.',
      fix: 'Consolidate rules or remove the duplicate.'
    }
  ],
  [
    'selector/parentless-ampersand',
    {
      summary: 'Parentless ampersand ignored',
      reason:
        'Selector "${selector}" uses "&" without an available parent selector in this context.',
      fix: 'Move the selector under a real parent selector, or remove the stray "&".'
    }
  ],
  [
    'selector/parentless-ampersand-combinators',
    {
      summary: 'Parentless ampersand leaves ${left}',
      reason:
        'Selector "${selector}" uses "&" without an available parent selector, and without it the selector ${result}.',
      fix: 'Move the selector under a real parent selector, or remove the stray "&".'
    }
  ],
  [
    'selector/comma-list-interpolation',
    {
      summary: 'Comma-list value in a selector',
      reason:
        'The value interpolated into selector "${selector}" is a comma-separated list; a list can\'t be spliced into a selector position.',
      fix: 'Use each() to distribute a rule over a list instead of interpolating the list into the selector.'
    }
  ],
  [
    'plugin/invalid-result',
    {
      summary: 'Function "${name}" returned ${what}, which is not a value',
      reason: '"${name}" (from "${plugin}") returned ${what}, by itself or inside a list. A call is replaced by the value its function returns, and ${what} has no CSS value.',
      fix: 'Return a dimension, color, string, keyword or list from "${name}", and write rules and declarations in the stylesheet.'
    }
  ],
  [
    'plugin/function-threw',
    {
      summary: 'Plugin function "${name}" threw',
      reason:
        'The @plugin function "${name}" failed while evaluating this call: ${reason}',
      fix: 'Fix the plugin function (its stack is attached), or stop calling it here. Run with breakOnError to stop at the first failure.'
    }
  ],
  [
    'eval/async-in-sync-position',
    {
      summary: 'Value needs to be awaited in a position that cannot wait',
      reason:
        'The ${where} still requires an already-settled value, but this one resolves asynchronously (typically a function call that returns a promise).',
      fix: 'Bind the value to a variable evaluated outside this position, or call the mixin directly instead of through a namespace path.'
    }
  ],
  [
    'plugin/load-failed',
    {
      /*
       * The summary carries the underlying failure verbatim: a load error is only
       * actionable if it says WHY, and the summary is what a thrown error's
       * message shows.
       */
      summary: 'Plugin "${specifier}" could not be loaded: ${reason}',
      reason: 'Loading the @plugin failed: ${reason}',
      fix: 'Check the plugin path and that the script runs without throwing at load time.'
    }
  ],
  [
    'plugin/log',
    {
      summary: 'Plugin function "${name}" reported a problem',
      reason: '${level}: ${message}',
      fix: 'Address what the plugin reported, or stop calling it here.'
    }
  ]
]);

const JESS_ERROR_CODE_SET: ReadonlySet<string> = new Set(TEMPLATES.keys());

export function isJessErrorCode(code: string): code is JessErrorCode {
  return JESS_ERROR_CODE_SET.has(code);
}

export type ParseErrorCode = Extract<JessErrorCode, `parse/${string}`>;

export function isParseErrorCode(code: string): code is ParseErrorCode {
  return code.startsWith('parse/') && JESS_ERROR_CODE_SET.has(code);
}

/**
 * Resolve a code's template strings, filling `${key}` placeholders from `meta`.
 * Unknown codes fall back to `parse/syntax-error`; unset keys render as `<key>`.
 */
export function resolveTemplate(
  code: JessErrorCode,
  meta: Record<string, unknown>
): Template {
  const t = TEMPLATES.get(code) ?? TEMPLATES.get('parse/syntax-error')!;
  return {
    summary: interpolate(t.summary, meta),
    reason: interpolate(t.reason, meta),
    fix: interpolate(t.fix, meta)
  };
}

function interpolate(s: string, meta: Record<string, unknown>): string {
  return s.replace(/\$\{(\w+)\}/g, (_: string, k: string) =>
    String(meta[k] ?? `<${k}>`)
  );
}

/**
 * Per-category presentation overrides. A code listed here pins its display tier
 * regardless of the severity default (e.g. promote an easy-to-miss warning to a
 * full code frame). Codes with no entry fall back to the severity default.
 */
const DISPLAY_OVERRIDES = new Map<string, DiagnosticDisplay>([
  /*
   * A comma-list spliced into a selector is subtle enough to always warrant the
   * full frame, even though it is only a warning.
   */
  ['selector/comma-list-interpolation', 'frame']
]);

/** The pinned display tier for a diagnostic `code`, if any. */
export function displayOverrideFor(
  code: string
): DiagnosticDisplay | undefined {
  return DISPLAY_OVERRIDES.get(code);
}
