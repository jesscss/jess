---
'@jesscss/plugin-less-compat': patch
'@jesscss/plugin-js': patch
---

A Less 4 plugin can call Less's own functions through `less.functions.functionRegistry.get('unit')`, and keep values in `less.data`, as `less-plugin-remcalc` does. The registry found only functions that plugins had added.
