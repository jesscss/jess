---
"@jesscss/core": patch
"@jesscss/compiler": patch
"@jesscss/plugin-less": patch
"@jesscss/plugin-less-compat": patch
---

Less 4 plugins that add a file manager work: pass them in `lessPlugin({ plugins })`. `less-plugin-npm-import`, `less-plugin-glob`, and the plugins Vite and `less-loader` add can load a Less document's imports, before the disk. `@jesscss/plugin-less-compat` exports `LessFileManager`, the `less.FileManager` those plugins extend. `lessCompatPlugin({ plugins })` refuses a file manager, as it loads no imports.

A plugin of the importing document's language now locates an import before the other plugins do, so it can supply its own text for a file that is also on disk. A folder named like an import no longer hides a file of that name in a search path.

`loadedUrls` lists the files a render's imports read. It was always empty.
