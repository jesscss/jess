---
"rollup-plugin-jess": patch
"vite-plugin-jess": patch
---

`<style lang="less">` and `<style lang="jess">` in a Vue component compile under Vite, with `scoped`, `module` and `src`. Each was the error `ENOENT`. The CSS of a `scoped` or `module` style is written without nesting, so `:deep()` works in a nested rule.

The CSS of a `.module.*` stylesheet is written without nesting under Vite too. `.card { :global { .btn { … } } }` lost its selector and renamed `.btn`; it now writes `.card .btn`.

Saving a stylesheet in Vite's dev server swaps its CSS without reloading the page. The page still reloads when the edit changes what `set()` does, and for a `.module.*` stylesheet.

Under Rollup, stylesheets that share a base name are emitted under their folders, such as `a/index.css` and `b/index.css`; both were `index.css`, and one was lost.

Source maps name the stylesheet. Vite's `css.devSourcemap` works, and Rollup emits the `.map` file its CSS names when `output.sourceMap` is set. The CSS string a stylesheet's module exports under Rollup no longer names a map file.

`vite-plugin-jess/client` and `rollup-plugin-jess/client` hold TypeScript types for `.less` and `.jess` imports, `set` and `vars` included. Add one to `compilerOptions.types`.
