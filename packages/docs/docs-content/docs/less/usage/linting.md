---
title: "Linting"
slug: "/usage/linting"
audiences:
  - less
origin: less
---
`--lint` checks a Less file without writing any CSS:

```bash
npx lessc --lint styles.less
```

It compiles the file and everything it imports, and reports what stops it from compiling:
a syntax error, an undefined variable or mixin, or a missing import.

```less title="styles.less"
.card {
  width: 10px;
  color: @brnad;
}
```

```text
✖ resolve/name-not-found [resolve]
  Name not found
  "@brnad" is undefined in this scope.
  Fix: Define "@brnad" or import a file that provides it.

  ╭─[styles.less:3:10]
2 │   width: 10px;
3 │   color: @brnad;
  │          ╿
4 │ }
  ╰─
```

It stops at the first error and exits with 1, so it works as a check before a commit or in CI.

It also prints warnings, such as something that is deprecated or that Less 5 reads
differently from Less 4. Warnings do not change the exit code. When there is nothing to
report, it prints nothing and exits with 0.

It checks one file at a time. Your [options](./less-options) apply, so pass the same ones as
when you compile. It does not check that a property name is real CSS.
