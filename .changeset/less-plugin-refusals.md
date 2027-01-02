---
'@jesscss/core': patch
'@jesscss/plugin-less-compat': patch
---

A Less 4 plugin that Less 5 cannot run fails with its name, the reason and what to do. `less-plugin-functions` and `less-plugin-est` failed with "Cannot read properties of undefined", and so did any plugin that threw while it was installed.
