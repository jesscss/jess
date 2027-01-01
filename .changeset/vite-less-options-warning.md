---
"rollup-plugin-jess": patch
"vite-plugin-jess": patch
---

Warns when a Vite config has options in `css.preprocessorOptions.less`. The plugin compiles `.less` files in place of Vite, so they had no effect, and nothing said so.
