---
"@jesscss/core": patch
"@jesscss/compiler": patch
"@jesscss/compiler-preset": patch
"@jesscss/plugin-less": patch
"@jesscss/plugin-less-compat": patch
"@jesscss/plugin-js": patch
---

Less 4 plugins that add a file manager work: pass them in `lessPlugin({ plugins })`. `less-plugin-npm-import`, `less-plugin-glob`, and the plugins Vite and `less-loader` add can load a Less document's imports, before the disk. These plugins are now installed before the stylesheet is parsed, so they are installed also when it does not parse. `@jesscss/plugin-less-compat` exports `LessFileManager`, the `less.FileManager` those plugins extend. `lessCompatPlugin({ plugins })` refuses a file manager, as it loads no imports.

The disk is now the fallback after every plugin, not something each plugin inherits. **Breaking for plugin authors:** `AbstractPlugin` no longer has `locate` and `getSource`. A plugin that calls `super.locate()` or `super.getSource()` calls `locateFile()` or `readSourceFile()` from `@jesscss/core` instead, and one that overrides only `getSource` now needs a `locate` that answers for its files. A plugin with both wins over the disk wherever it is listed. The files a plugin with only `locate` finds are read from disk, no longer by the first plugin that has a `getSource`; a plugin with only `getSource` is never asked.

A file a plugin supplies keeps the name the plugin gave it, `?` and `#` included, and is parsed in the language of the document that imports it when no plugin parses its extension.

File managers also load the imports of a stylesheet with `@plugin`, which compiles in the script sandbox: Vite's and `less-loader`'s work there, for files in the folders the sandbox can read. A Less plugin whose functions cannot run in the sandbox fails with one message that says what to do.

A folder named like an import no longer hides a file of that name in a search path.

`loadedUrls` lists the files a render read: imports, data and script modules, `@plugin` scripts, and the files of `data-uri()` and `image-size()`. It was always empty. A file that a script loads itself is not listed.
