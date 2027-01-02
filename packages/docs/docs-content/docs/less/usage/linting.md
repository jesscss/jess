---
title: "Linting"
slug: "/usage/linting"
audiences:
  - less
origin: less
---
`--lint` checks Less files, and the files of yours they import, without writing any CSS:

```bash
npx lessc --lint app.less admin.less
```

For example, in `app.less`:

```less title="app.less"
@gap: 8px;

.card {
  padding: @gpa;
  widht: 100%;
  border: 1px dashd red;

  &:hovr { color: red; }
}

.empty { }
```

```text
app.less
  4:12  error    resolve/name-not-found                 Name not found: "@gpa" is undefined in this scope.
   5:3  warning  property-no-unknown                    Unknown property: 'widht'
  6:15  warning  declaration-property-value-no-unknown  Unknown value "dashd" for property "border"
   8:4  warning  selector-pseudo-class-no-unknown       Unknown pseudo-class selector ":hovr"
  11:8  warning  block-no-empty                         Do not use empty rulesets
Linted 1 file(s): 1 error(s), 4 warning(s)
```

It reports:

- what stops the file from compiling: a syntax error, an undefined variable or mixin, a missing import
- deprecated Less, and Less that version 5 reads differently from version 4
- CSS that a browser would ignore: a property, value, function, unit, selector or media feature that does not exist
- likely mistakes: a duplicate property or selector, an empty rule, a shorthand that overrides the line above it, a guard that can never match

It does not guess about a value that depends on a variable, a mixin or math.

An error makes it exit with 1. Warnings do not, so a rule that should fail your build needs to
be an error.

## Change a rule

Set rules in a `styles.config.mjs` next to your files or in a folder above them. Each can be
`'off'`, `'warn'` or `'error'`:

```js title="styles.config.mjs"
export default {
  lint: {
    rules: {
      'block-no-empty': 'off',
      'property-no-unknown': 'error'
    }
  }
};
```

`--quiet` prints errors only. Your other [options](./less-options) apply too, so pass the same
ones as when you compile.

## Stylelint

We recommend not using Stylelint to lint your stylesheets. `lessc --lint` finds more mistakes,
takes less than half the time, and reads Less the way the compiler does.
