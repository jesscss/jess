---
title: "Linting"
slug: "/usage/linting"
audiences:
  - less
origin: less
---
Two commands check Less files without writing CSS. They find different things, so a
project can use both:

| | `lessc --lint` | `jess lint` |
|---|---|---|
| Finds | What stops the file from compiling: an undefined variable or mixin, a missing import, a syntax error | Likely mistakes in a file that may compile fine: a misspelled property, an empty rule, a wrong hex color |
| How | Compiles the file and everything it imports | Reads each file by itself |
| Files | One | Many, by pattern |
| Comes with | `less` | `jess` |
| Settings | Your [Less options](./less-options) | Rules you turn on, off, or into errors |

Take this file:

```less title="src/app.less"
@import "theme";

.card {
  widht: 10px;
  color: @brnad;
}

.empty {
}
```

## `lessc --lint`

```bash
npx lessc --lint src/app.less
```

```text
✖ resolve/name-not-found [resolve]
  Name not found
  "@brnad" is undefined in this scope.
  Fix: Define "@brnad" or import a file that provides it.

  ╭─[src/app.less:5:10]
4 │   widht: 10px;
5 │   color: @brnad;
  │          ╿
6 │ }
  ╰─
```

It stops at the first error, and exits with 1. Deprecation warnings are printed too, which
makes it a good first check when you move a project to Less 5.

## `jess lint`

```bash
npm install --save-dev jess@alpha
npx jess lint "src/**/*.less"
```

```text
src/app.less
  4:3  warning  property-no-unknown  Unknown property: 'widht'
  8:8  warning  block-no-empty       Do not use empty rulesets
Linted 2 file(s): 0 error(s), 2 warning(s)
```

Each line has the line and column, the severity, the rule, and the problem. It does not
compile, so it says nothing about `@brnad`.

### Choose the rules

Put your settings in `styles.config.js`, in the folder of your `package.json`:

```js title="styles.config.js"
export default {
  lint: {
    files: ['src/**/*.less'],
    rules: {
      'property-no-unknown': 'error',
      'block-no-empty': 'off'
    }
  }
};
```

With `files` set, `npx jess lint` needs no pattern:

```text
src/app.less
  4:3  error  property-no-unknown  Unknown property: 'widht'
Linted 2 file(s): 1 error(s), 0 warning(s)
```

A rule is `'off'`, `'warn'` or `'error'`. Names match Stylelint's where the rule does the
same job. The [full list](https://github.com/jesscss/jess/tree/dev/packages/lint#stable-rules)
is in the package's README.

### In CI

An error exits with 1. Warnings do not, unless you say so:

```json title="package.json"
{
  "scripts": {
    "lint:less": "lessc --lint src/app.less && jess lint --max-warnings 0"
  }
}
```

`--format json` prints every problem with its rule, position and severity, for an editor or
another tool.

## Stylelint

If you already use Stylelint with [`postcss-less`](https://github.com/shellscape/postcss-less),
it reads Less 5 files as well. Tell it about the new at-rules:

```js title="stylelint.config.js"
export default {
  customSyntax: 'postcss-less',
  rules: {
    'property-no-unknown': true,
    'at-rule-no-unknown': [true, { ignoreAtRules: ['use', 'compose', 'expose'] }]
  }
};
```
