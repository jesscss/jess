/**
 * A deprecated feature in the language.
 *
 * Each deprecation has:
 * - `id`: Unique kebab-case identifier
 * - `description`: Human-readable description (optional)
 */
export class Deprecation {
  /** Unique ID for this deprecation in kebab case */
  readonly id: string;

  /** Human-readable description */
  readonly description: string | null;

  /**
   * Constructs a deprecation.
   */
  constructor(
    id: string,
    options: {
      description?: string | null;
    } = {}
  ) {
    this.id = id;
    this.description = options.description ?? null;
  }

  toString(): string {
    return this.id;
  }

  /**
   * Returns the deprecation with a given ID, or null if none exists.
   */
  static fromId(id: string): Deprecation | null {
    return Deprecation.values.find(d => d.id === id) ?? null;
  }

  /**
   * All known deprecations.
   * Add new deprecations here as they are introduced.
   */
  static readonly values: Deprecation[] = [
    new Deprecation('mixin-call-no-parens', {
      description: 'Calling a mixin without parentheses is deprecated.'
    }),
    new Deprecation('mixin-call-whitespace', {
      description: 'Whitespace between a mixin name and parentheses for a mixin call is deprecated.'
    }),
    new Deprecation('dot-slash-operator', {
      description: 'The ./ operator is deprecated.'
    }),
    new Deprecation('variable-in-unknown-value', {
      description: '@variable in custom property values is treated as literal text.'
    }),
    new Deprecation('variable-in-at-rule-prelude', {
      description: 'A bare @variable in an at-rule prelude (e.g. @media @foo) is deprecated. Use @{variable} interpolation instead.'
    }),
    new Deprecation('property-in-unknown-value', {
      description: '$property in custom property values is treated as literal text.'
    }),
    new Deprecation('numeric-variable-name', {
      description: 'A Less variable name that starts with a digit (e.g. @14px) is deprecated.'
    }),
    new Deprecation('trailing-combinator', {
      description: 'A selector that ends in a combinator is deprecated. Put the combinator on each nested rule instead.'
    }),
    new Deprecation('inline-javascript', {
      description: 'Inline JavaScript (in backticks) is deprecated. Use a JavaScript module with @use instead.'
    }),
    new Deprecation('less-plugin', {
      description: 'Less @plugin is deprecated. Use @use / @-use for script integration in .less files.'
    }),
    new Deprecation('disable-plugin-rule-option', {
      description: 'disablePluginRule is deprecated. Use disableScriptModules instead.'
    }),
    new Deprecation('dump-line-numbers-option', {
      description: 'dumpLineNumbers is deprecated and has no effect: no line-number comments or media queries are emitted. Use source maps instead.'
    }),
    new Deprecation('insecure-option', {
      description: 'insecure is deprecated and has no effect: remote imports are https-only and always verify the server certificate.'
    }),
    new Deprecation('strict-imports-option', {
      description: 'strictImports is deprecated and has no effect: every @import is processed where it is written.'
    }),
    new Deprecation('ie-compat-option', {
      description: 'ieCompat is deprecated and has no effect: data-uri() always inlines the file.'
    })
  ];

  /**
   * Used for deprecations coming from user-authored code.
   */
  static readonly userAuthored = new Deprecation('user-authored', {
    description: null
  });
}

/** A deprecated spelling a parser reads and notes, warned about by the compiler and by editors. */
export type DeprecatedSyntaxId = 'variable-in-unknown-value' | 'numeric-variable-name' | 'trailing-combinator' | 'inline-javascript';

/** How a warning names a deprecated spelling, `written` being its text, and what to write instead. */
export function deprecatedSpelling(id: DeprecatedSyntaxId, written = ''): { what: string; fix: string } {
  switch (id) {
    case 'variable-in-unknown-value':
      return { what: `\`${written}\` in a custom property`, fix: `Write \`@{${written.slice(1)}}\` for the value of the variable.` };
    case 'numeric-variable-name':
      return { what: `The variable name \`${written}\``, fix: 'Start the name with a letter, `-` or `_`.' };
    case 'trailing-combinator':
      return { what: `A selector that ends in a combinator (\`${written}\`)`, fix: `Put the combinator on each nested rule: \`a { ${written} b { … } }\`.` };
    case 'inline-javascript':
      return { what: 'Inline JavaScript', fix: 'Write a function in a JavaScript file and load it with `@use`.' };
  }
}
