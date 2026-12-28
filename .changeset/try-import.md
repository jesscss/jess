---
"@jesscss/core": patch
"@jesscss/plugin-less": patch
"@jesscss/plugin-scss": patch
"@jesscss/plugin-node-modules": patch
---

A plugin names the files an import could be with `tryImport({ specifier, importer, statement })`, which replaces `expandImport(importPath, currentDir)`. Jess asks it only after it has looked for a plugin that supports the extension. Every question about an import goes to the importing language's plugin first, so where that plugin is listed no longer changes the result. `resolve` is also given the import as written.
