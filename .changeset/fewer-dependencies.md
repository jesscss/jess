---
'@jesscss/core': patch
'@jesscss/fns': patch
'@jesscss/lint': patch
'@jesscss/compiler': patch
'jess': patch
---

Installs fewer packages. `lodash-es`, `superstruct` and `@ungap/set-methods` were not used, and the last one added methods to the global `Set`. `linecraft` is already part of the built files. `@jesscss/lint` uses `glob` 15, which needs 5 packages where version 10 needed about 30, and has no reported vulnerabilities.
