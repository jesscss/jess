---
"@jesscss/core": patch
"@jesscss/compiler": patch
"@jesscss/compiler-preset": patch
"@jesscss/plugin-less": patch
"@jesscss/plugin-less-compat": patch
"@jesscss/plugin-js": patch
---

Less 4 plugins that add a file manager work: pass them in `lessPlugin({ plugins })`. `less-plugin-npm-import`, `less-plugin-glob`, and the plugins Vite and `less-loader` add can load a Less document's imports, before the disk. `@jesscss/plugin-less-compat` exports `LessFileManager`, the `less.FileManager` those plugins extend. `lessCompatPlugin({ plugins })` refuses a file manager, as it loads no imports.

The disk is now the fallback after every plugin, not something each plugin inherits. **Breaking for plugin authors:** `AbstractPlugin` no longer has `locate` and `getSource`. A plugin that calls `super.locate()` or `super.getSource()` calls `locateFile()` or `readSourceFile()` from `@jesscss/core` instead, and one that overrides only `getSource` now needs a `locate` that answers for its files. A plugin with both wins over the disk wherever it is listed.

A stylesheet with `@plugin` whose compile has a Less plugin that cannot run in the script sandbox (Vite's, `less-loader`'s) fails with one message that says what to do.

A folder named like an import no longer hides a file of that name in a search path.

`loadedUrls` lists the files a render's imports read. It was always empty.
