---
title: "Developing Less"
slug: "/usage/developing-less"
audiences:
  - less
origin: less
---
Less 5 is made in two repositories:

- [less/less.js](https://github.com/less/less.js), on the `alpha` branch: the `less` package, with `less.render()`, `lessc` and the development build for the browser.
- [jesscss/jess](https://github.com/jesscss/jess): the compiler inside it, the Less functions, and these docs.

A change to how Less compiles goes in `jesscss/jess`. Its
[README](https://github.com/jesscss/jess#readme) says how to build and test it.

## Work on the `less` package

You need [Node.js](https://nodejs.org) 20.19 or 22.12 and up, and [pnpm](https://pnpm.io).

```bash
git clone --branch alpha https://github.com/less/less.js.git
cd less.js
pnpm install
pnpm test
```

To compile a file with your copy:

```bash
node packages/less/bin/lessc path/to/file.less
```

Read the [contributing guide](https://github.com/less/less.js/blob/alpha/CONTRIBUTING.md)
before you open a pull request.

## Less 4

Less 4 is on the `master` branch of [less/less.js](https://github.com/less/less.js).

## Load files your own way

To load imports from somewhere other than the disk, write a plugin with a
[file manager](./plugins#file-managers).
