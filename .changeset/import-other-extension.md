---
"@jesscss/core": patch
"@jesscss/plugin-js": patch
---

A stylesheet imports a file whose extension names no language, such as `theme.txt` or `vars.php`, in its own language; it said "No plugin found for extension". An import that a `@plugin` stylesheet does not find now says which folders its sandbox can read.
