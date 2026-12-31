# styles-config

**A shared configuration schema and loader for styling tools (Jess, Less, Sass,
Tailwind, …).**

`styles-config` is part of the [Jess](https://github.com/jesscss/jess) project.
It is published **unscoped** — the package name is `styles-config`, not
`@jesscss/config`.

## Overview

`styles-config` provides a unified configuration format and loading system that
works across multiple CSS preprocessors and styling frameworks. It lets you define
configuration once and use it with different tools, or maintain separate
configurations for different frameworks. Jess itself reads its compile options
through this loader.

## Features

- **Universal Configuration Format**: Single configuration structure that works with multiple styling frameworks
- **Framework-Specific Options**: Support for Less, Sass, Jess, and other framework-specific settings
- **Per-File Configuration**: Override settings for specific input or output files using paths or glob patterns
- **Flexible Loading**: Supports multiple config file formats (JSON, YAML, JavaScript, TypeScript)
- **Smart Merging**: Combines compile, language, input, and output settings intelligently

## Installation

```sh
npm install styles-config
```

Published to npm under both the `latest` and `alpha` dist-tags.

## Configuration File Format

Create a configuration file in your project root. Supported file names:

- `styles.config.{c,m}?{js,ts}` e.g. `styles.config.ts`

### Configuration Structure

```typescript
interface StylesConfig {
  compile?: {
    plugins?: PluginInterface[];
    searchPaths?: string[];
    enableJavaScript?: boolean;
    mathMode?: 'always' | 'parens-division' | 'parens' | 'strict';
    unitMode?: 'loose' | 'preserve' | 'strict';
    functionMode?: 'preserve' | 'error';
    unresolvedBuiltins?: 'off' | 'warn' | 'error';
  };
  input?: InputOptions | InputOptions[];
  output?: OutputOptions | OutputOptions[];
  lint?: {
    files?: string | string[];
    ignoreFiles?: string | string[];
    reportSyntax?: boolean;
    rules?: Record<string, LintRuleSetting>;
  };
  language?: {
    less?: LessOptions;
    scss?: Record<string, any>;
    css?: Record<string, any>;
    jess?: Record<string, any>;
    [key: string]: any;
  };
}

interface InputOptions {
  file?: string;  // Path or glob pattern to match input files
  mathMode?: MathMode;
  unitMode?: UnitMode;
  // ... any compile or language options to override
}

interface OutputOptions {
  file?: string;  // Path or glob pattern to match output files
  collapseNesting?: false | 'native' | 'compact' | 'concat';  // applies to every source dialect
  compress?: boolean;
  sourceMap?: boolean;
  // ... any output options to override
}

type LintSeverity = 'off' | 'warn' | 'error';
type LintRuleSetting = LintSeverity | null | readonly [
  LintSeverity | null,
  { ignore?: readonly string[]; include?: readonly string[] }?
];
```

### Equality is not a configurable mode

There is no `equalityMode` option. Which comparison `==` or `=` means is
carried by the node the dialect front end lowers to, not by a flag the
evaluator reads from this config: `.less` `=` and `.jess` `=` lower to the
loose comparison, `.jess` `==` lowers to the type-equal comparison, and
`.scss` `==` lowers to the named `sass-equal` primitive (type-equal for a
numeric pair, loose otherwise). `sass-equal` still dispatches on operand type
at evaluation, because the operand types are not known until then — that
dispatch is the primitive's definition, not an ambient mode. See
`docs/design/RESOLVED-SEMANTICS-AND-NAMING.md` §5.1 and §7.3.

### Example Configuration

```javascript
// styles.config.js
export default {
  compile: {
    mathMode: 'parens-division',
    unitMode: 'loose',
    searchPaths: ['./src/styles', './node_modules']
  },
  input: [
    // Default input options (no file pattern)
    { leakyRules: false },
    // Override for legacy files
    { file: 'legacy/**/*.less', mathMode: 'always', leakyRules: true }
  ],
  output: [
    // Default output options
    { sourceMap: true, compress: false },
    // Override for minified builds
    { file: '**/*.min.css', compress: true, sourceMap: false }
  ],
  lint: {
    files: ['src/**/*.{css,less,scss,jess}'],
    rules: {
      'property-no-unknown': 'error',
      'declaration-block-no-duplicate-properties': ['warn', { ignore: ['consecutive-duplicates'] }]
    }
  },
  language: {
    less: {
      rewriteUrls: 'local'
    },
    scss: {
      precision: 10,
      outputStyle: 'expanded'
    }
  }
};
```

## Usage

### Loading Configuration

```typescript
import { loadConfig, loadConfigSync } from 'styles-config';

// Async loading
const config = await loadConfig('/path/to/project');

// Sync loading
const config = loadConfigSync('/path/to/project');
```

### Getting Merged Options

Use the `getOptions` function to get merged options for a specific file:

```typescript
import { loadConfigSync, getOptions } from 'styles-config';

const config = loadConfigSync();

// Language is inferred from the input file extension
const options = getOptions(config, {
  input: 'src/styles/main.less',
  output: 'dist/main.css'
});

// Or explicitly specify the language
const options = getOptions(config, {
  language: 'less',
  input: 'src/styles/main.less',
  output: 'dist/main.css'
});

// Get default options for a language (no file matching)
const defaults = getOptions(config, { language: 'scss' });
```

### How Options Are Merged

Options are merged in this priority order (later wins):

1. **Compile options** (`compile.*`) - base settings
2. **Language-specific options** (`language.less`, etc.) - language defaults
3. **Matched input options** (`input[]` entries matching the input file)
4. **Matched output options** (`output[]` entries matching the output file)

For example, with this config:

```javascript
{
  compile: { mathMode: 'parens-division' },
  input: [
    { leakyRules: false },
    { file: 'legacy/**/*.less', mathMode: 'always', leakyRules: true }
  ],
  output: [
    { compress: false },
    { file: '**/*.min.css', compress: true }
  ],
  language: {
    less: { allowCallerScope: true }
  }
}
```

Calling `getOptions(config, { input: 'legacy/old.less', output: 'dist/old.min.css' })`:
- `mathMode: 'always'` - from matched input (overrides compile)
- `leakyRules: true` - from matched input (overrides default input)
- `allowCallerScope: true` - from language.less
- `compress: true` - from matched output (overrides default output)

### File Matching

Both `input` and `output` options support file matching via the `file` property:

- **Exact paths**: `src/styles/main.less`
- **Relative paths**: `main.less` (matches any file with that basename)
- **Glob patterns**: `legacy/**/*.less`, `**/*.min.css`

Entries without a `file` property serve as defaults and always apply.

## Use Cases

### Single Framework Projects

```javascript
// styles.config.js
export default {
  output: {
    sourceMap: true,
    compress: process.env.NODE_ENV === 'production'
  },
  language: {
    less: {
      leakyRules: false
    }
  }
};
```

### Multi-Framework Projects

```javascript
// styles.config.js
export default {
  compile: {
    mathMode: 'parens-division',
    unitMode: 'loose'
  },
  output: {
    sourceMap: true,
    compress: false
  },
  language: {
    less: {
      rewriteUrls: 'local'
    },
    scss: {
      precision: 10,
      outputStyle: 'expanded'
    }
  }
};
```

### Per-File Overrides

```javascript
// styles.config.js
export default {
  compile: {
    mathMode: 'parens-division'
  },
  input: [
    // Modern files use strict math
    { file: 'src/modern/**/*.less', mathMode: 'strict' },
    // Legacy files need legacy behavior
    { file: 'src/legacy/**/*.less', mathMode: 'always', leakyRules: true }
  ],
  output: [
    // Development builds
    { sourceMap: true, compress: false },
    // Production minified builds
    { file: 'dist/**/*.min.css', compress: true, sourceMap: false }
  ]
};
```

### Framework-Agnostic Tools

Build tools can use the configuration format to support multiple styling frameworks:

```typescript
import { loadConfig, getOptions } from 'styles-config';

const config = await loadConfig(projectRoot);

// Options are automatically merged based on input/output files
// Language is inferred from the input extension
const options = getOptions(config, {
  input: file,
  output: outputPath
});
```

## API Reference

### `loadConfig(searchFrom?: string): Promise<StylesConfig | null>`

Asynchronously loads configuration from the file system, searching from the given directory up to the root.

### `loadConfigSync(searchFrom?: string): StylesConfig`

Synchronously loads configuration from the file system.

### `loadConfigFromPath(filePath: string): Promise<StylesConfig | null>`

Loads configuration from a specific file path (async).

### `loadConfigFromPathSync(filePath: string): StylesConfig`

Loads configuration from a specific file path (sync).

### `getOptions(config: StylesConfig, params?: GetOptionsParams): Record<string, any>`

Merges configuration based on language, input file, and output file.

**Parameters:**
- `config`: The styles configuration object
- `params.language`: Language key (e.g., 'less', 'scss'). Inferred from input extension if not provided.
- `params.input`: Input file path for matching input options
- `params.output`: Output file path for matching output options

**Returns:** Merged options object

## Supported Frameworks

- **Jess** - JavaScript Enhanced Style Sheets
- **Less** - The dynamic stylesheet language
- **Sass/SCSS** - Syntactically Awesome Style Sheets
- **Tailwind CSS** - Utility-first CSS framework (via plugins)
- **PostCSS** - Tool for transforming CSS with JavaScript
- **Any custom framework** - Extensible to support any styling tool

## Contributing

This package is designed to be extensible. To add support for a new framework:

1. Add the framework's options type to `src/types.ts`
2. Add the extension mapping in `src/options.ts` if needed
3. Update the documentation

## Status

Alpha. Part of the Jess monorepo, which is early software under active
development. Please [report issues](https://github.com/jesscss/jess/issues).

## Links

- Repository: <https://github.com/jesscss/jess>
- Documentation: <https://jesscss.github.io/> (currently pre-alpha content)

## License

[MIT](https://github.com/jesscss/jess/blob/dev/LICENSE)
