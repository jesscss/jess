---
title: "Linting"
slug: "/usage/linting"
audiences:
  - less
origin: less
---
Linting finds mistakes in your Less files without writing CSS.

```bash
npm install --save-dev jess@alpha
npx jess lint "src/**/*.less"
```

For this file:

```less title="src/app.less"
@import "theme";

.card {
  widht: 10px;
  color: @brnad;
}

.empty {
}
```

it prints the line and column, the severity, the rule and the problem:

```text
src/app.less
  4:3  warning  property-no-unknown  Unknown property: 'widht'
  8:8  warning  block-no-empty       Do not use empty rulesets
Linted 2 file(s): 0 error(s), 2 warning(s)
```

It finds misspelled properties and at-rules, wrong hex colors, properties written twice, empty
rules and syntax errors. The [full list of rules](https://github.com/jesscss/jess/tree/dev/packages/lint#stable-rules)
is in the package's README.

## Settings

Turn rules `'off'`, or make them a `'warn'` or an `'error'`, in `styles.config.js`:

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

With `files` set, `npx jess lint` is enough. It exits with 1 when it finds an error. Add
`--max-warnings 0` to fail on warnings too.

## Undefined variables and mixins

`jess lint` reads each file by itself, so it does not know what an import defines. To find
`@brnad`, compile the file without writing CSS:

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
