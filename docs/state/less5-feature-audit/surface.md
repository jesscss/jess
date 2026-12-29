# Surface audit: using Less 5 (not the language)

Tested 2026-12-24 against `audit/rig` (Less 5.0.0-beta.1 unreleased, Jess 2.0.0-alpha.38). Test files: `rig/surface/`; toolchains: not kept.
Paths: `LO` = `packages/docs/docs-content/docs/less/usage/less-options.md`; `PU` = `usage/programmatic-usage.md`; `BR` = `usage/using-less-in-the-browser.md`; `MIG` = `usage/migrating-to-v5.md`; `DD` = `docs/architecture/core/DESIGN-DECISIONS.md`; `R8` = `docs/architecture/core/spec/R8-browser-runtime.md`; `L5` = less.js `packages/less/`.

| Feature | Where the intent is recorded | What I ran | Status | Notes |
|---|---|---|---|---|
| **Toolchains** | | | | |
| Vite built-in Less (`css.preprocessorOptions`) | `tools/frameworks-using-less.md:22` lists it; no owner ruling removes it. DD:449 (A12) makes `addFileManager` a non-goal but does not mention Vite | `import './plain.less'` in Vite 5.4, 6.4, 7.3, 8.4 with less@5 | MISSING | Every file fails: `[less] Class extends value undefined is not a constructor or null` (Vite extends `less.FileManager`) |
| webpack `less-loader` | `tools/frameworks-using-less.md:20`, `third-party-compilers.md:18`. DESIGN-DECISIONS-NOTES.md:635: options kept because "Ant Design via less-loader depend on `modifyVars`"; owner: "oh if ant design uses them we should use them" | less-loader 13.1.3 + webpack 5 | MISSING | Same TypeError on every file; `webpackImporter:false` also fails; peer range excludes 5 |
| Vue `<style lang="less">` with `vite-plugin-jess` | Owner approved it 2026-12-24 (`LESS5-FEATURE-AUDIT.md`, "Decided") | `App.vue`, plugin before and after `vue()`: plain, `scoped`, `module`, `src`, `@import`; build and dev on Vite 5 to 8 | WORKS | `@expose` in a block writes its `var()`, but nothing can import `set` from a block: put it in a `.less` file. Svelte's `svelte-preprocess` fails on missing `result.imports` |
| `rollup-plugin-postcss`, `svelte-preprocess` | `third-party-compilers.md` | each with less@5 | MISSING | Both fail only because `result.imports` is undefined |
| `gulp-less` | `third-party-compilers.md` | compile | WORKS | |
| **Official browser output** | | | | |
| No parser in the page bundle | Owner: "we don't want ANY parsing in browser for the official browser build" | Vite 5/6/7/8 builds, module list + text search | WORKS | Simple exposed sheet: 413 B JS; `lightness()` and CSS Modules page: 3.6 KB; unexposed sheet: 0 B |
| Production build, assets, `url()` | R8:16 owner: "Compiling in Vite / Rollup and whatnot would therefore produce .css and a .js tiny bundle module with an API." | Vite build | WORKS | |
| `set(values, element?)`, `vars()` | BR:77, BR:107 | jsdom: root, element, camelCase, unknown name, colour name, `colorNames` | WORKS | Bad names and non-hex colours throw as documented; `rgb()`/`oklch()` are refused only where a calculation needs the colour |
| Server-side rendering | BR:107 | `build.ssr` and `ssrLoadModule` | WORKS | |
| CSS Modules `.module.less` | R8:436 | class map, `&__el`, with `@expose` | WORKS | |
| `?inline` | R8:447 | Vite build and SSR | WORKS | |
| Hot update, the imported file itself | R8 slice 4, `handleHotUpdate` | edit `theme.less` and `plain.less` in dev, in Chrome on Vite 5 to 8; `card.module.less` and `?inline` at the server | WORKS | The style is swapped. The page reloads when the edit changes what `set()` does, and for `.module.*` and `?inline` |
| Hot update / watch, a file it `@import`s | same | edit `parts/tokens.less` (Vite dev), same under Rollup `watch` | WRONG | Nothing happens: no reload, no rebuild; even a page reload serves the old CSS until the entry file is edited or the server restarts. Only the entry is watched and the render cache is keyed on its text |
| TypeScript types for `.less` imports with `@expose` | `vite-plugin-jess` README | `import { set } from './theme.less'` in `tsc`, with `vite-plugin-jess/client` and `rollup-plugin-jess/client` | WORKS | One declaration serves every stylesheet, so keys are `string` |
| Rollup build, CSS asset | rollup-plugin-jess README | build | WORKS | |
| Rollup: two sheets with the same base name | README `cssFileName` | `a/index.less` + `b/index.less` | WORKS | `a/index.css` and `b/index.css` |
| Rollup: CSS source map | `config` option | `config.output.sourceMap:true` | WORKS | The `.map` is emitted beside the CSS that names it |
| Vite `css.devSourcemap` | `vite-plugin-jess` README | dev server, Vite 5 to 8 | WORKS | Names `theme.less`, the files it imports, and a `.vue` file. Vite has no CSS maps in a build |
| Vite aliases in `@import "@/shared.less"` | Not recorded | `resolve.alias` | QUESTION | `Import not found`. `~pkg/x.less` also fails; plain `pkg/x.less` works |
| `styles.config`, `@plugin`, npm imports, `config` option through the Vite plugin | README Options | build | WORKS | The `config` option beats the file |
| Errors and warnings through Vite/Rollup | R8 "Diagnostics" | undefined variable, twice-declared exposed variable | WORKS | Right file, line, column and frame; text is only "Name not found" (see Errors) |
| `import 'less'` for the web | DD:249 owner: "either it errors as not supported or works ONLY WITH the dev build" | esbuild browser bundle; call `render` | WORKS | 2.8 KB stub that throws one clear message |
| **Development browser build** | | | | |
| `<link rel="stylesheet/less">`, `<style type="text/less">`, `media`, relative `url()` | BR:145 | jsdom + localhost page | WORKS | |
| `render()` promise/callback, `refresh()`, `modifyVars()`, `pageLoadFinished`, options from `window.less` | BR:156 | same | WORKS | `modifyVars` warns once, as the owner ruled |
| `@import` in a page sheet | BR:156 "a subset of the Less 4 browser API"; no owner ruling | `<link>` to a sheet with `@import "vars.less"` | QUESTION | Refused with a clear message. Most real sheets import something |
| `@use "#less"` in the dev build | Owner 2026-12-24: "the functions should still exist" | `less.render('@use "#less"; …')` | MISSING | `Import "#less" could not be loaded … single-file only`. So no modern-mode function example runs in a playground |
| `sourceMap` option in the dev build | none | `sourceMap:{sourceMapFileInline:true}` | PARTIAL | `Buffer is not defined` |
| Errors shown in the page, `data-env`/`data-poll`, `watch()`, `errorReporting`, `less.functions` | Not documented for v5 | same page | QUESTION | Errors go to the console only; the rest are ignored |
| **`less.render` options** | | | | |
| `math` listed values | LO:101 | all names and 0/1/2 | WORKS | |
| `math` invalid value; `strict-legacy` | LO:20 "Any other value is an error"; LO:118 "means `parens`" | `math:'bogus'`, `'strict-legacy'`, and `lessc --math=` | WRONG | Both silently use the default: `1 + 1` → `2` |
| `strictMath` | LO:189, DD:84 (J8) | `strictMath:true` | WRONG | Ignored without a warning: `1 + 1` → `2`; should be `parens` plus a warning |
| `relativeUrls` | LO:199, DD:119 (J23) | imported `inc/btn.less` with `url(i.png)` | WRONG | Ignored without a warning: `url(i.png)`, should be `url(inc/i.png)` |
| `unitMode`, `strictUnits`, `moduleMode`, `collapseNesting` | LO:208–255 | all values and invalid ones | WORKS | |
| `rewriteUrls` | LO:45 | off/local/all/true/false | WORKS | `'bogus'` is silently ignored |
| `rootpath` | LO:32 | folder; CDN host + `../up.png` | WRONG | `https://cdn.example.com/` + `../up.png` → `url(https://up.png)`; the host is lost. Plain relative URLs are right |
| `urlArgs` | LO:311 | `url(a.png)`, `url(#frag)` | WRONG | `url(#f)` → `url(?v=1#f)`, which breaks SVG `filter`/`clip-path`/`mask` references. File URLs are right |
| `paths` / `--include-path` | LO:24 | absolute, relative, string | WRONG | Relative paths resolve from the entry file's folder, not the working directory: `lessc -Ishared src/p.less` → `Import not found`. Absolute works. A string `paths` fails |
| `globalVars`, `modifyVars`, `banner` | DD:249 owner: "for Node.js no warning is necessary" | many shapes, modern mode, imported files, antd `hack` | WORKS | `globalVars:{x:true}` throws |
| `compress` | LO:341, DD:228 | true/false | WORKS | |
| `javascriptEnabled` | LO:285 | true → error | REMOVED | Documented removal |
| `dumpLineNumbers` | DD:236 owner 2026-10-04: accepted with a deprecation warning and ignored | `dumpLineNumbers:'comments'` | PARTIAL | Ignored, but no warning |
| `ieCompat`, `insecure`, `strictImports` | LO:277, LO:395, MIG:616 | each | PARTIAL | Dropped with no warning; the same keys in `styles.config` do warn |
| `allowRemoteImports` | LO:354 | `{allowRemoteImports:[…]}` | MISSING | Silently ignored |
| `processImports:false` | API | render | WORKS | |
| Unknown option names | none | `{foo:1}` | QUESTION | Silently ignored |
| **API** | | | | |
| Promise, callback, `renderFile`, ESM and CJS, `version`, `logger` add/remove | PU:8–70 | each | WORKS | Docs say a callback call is synchronous and returns no promise; it is async and returns one |
| `output.imports` | PU:15 "array of string filenames of the imports referenced" | render with imports | MISSING | Always `undefined`; breaks every watcher that relies on it |
| `output.warnings` | API | render | WORKS | |
| `less.parse`, `less.functions`, `less.tree`, `less.FileManager` | DD:449 owner rules out the full `less.tree`; nothing on `parse`/`functions` | typeof | QUESTION | All undefined; `L5/lib/index.js` calls it a "COMPAT GAP" |
| TypeScript types | `L5/lib/options.d.ts` exists | `import less from 'less'` in strict TS | MISSING | TS7016, no `types` in package.json. `@types/less` rejects `unitMode`, `renderFile`, `warnings` and numeric `modifyVars` |
| **Errors as a user sees them** | | | | |
| Undefined name, missing import, error in an imported file | `L5/V5-STATUS.md:69` "Precise diagnostics" | render and `lessc` | PARTIAL | Position and extract are right, but the message is only "Name not found" / "Import not found", never the name |
| Syntax error inside a rule | same | missing semicolon, missing colon, stray token, extra `)`, string with no end | OK (2026-12-29) | `.a {⏎ color: red;⏎ width 10px;⏎}` → `Unexpected Less syntax.` at `width`, on its own line |
| Unbalanced `}`/string/`)` | same | each | WORKS | Missing `)`/`}` is reported on the next line or at the end |
| Warning extract | same | `w: 1px + 1em` in `lessc --verbose` | PARTIAL | The source line is blank (`lines: undefined`). The everyday `100% - 10px` warns "Unit has no CSS spelling" although the output is right |
| UTF-8 BOM in an imported file | none | file starting with a BOM | WRONG | BOM is copied mid-CSS, so the first selector never matches |
| **`lessc`** | | | | |
| Help, version, stdin/stdout, output file, exit codes, mode/url/vars/compress flags | `command-line-usage.md` | each | WORKS | |
| Documented flags that are rejected: `-m=`, `-rp=`, `-ru=`, `--strict-math`, `-sm=on`, `--strict-units=true`, `--relative-urls`, `--strict-imports`, `--allow-remote-imports` | LO:45–354, MIG:616 | each | MISSING | "not supported", exit 1 |
| `--line-numbers=` | DD:236, owner 2026-10-04: accepted | `--line-numbers=comments` | MISSING | "not supported" |
| `--lint`, `--depends`/`-M`, `--plugin=` | LO:332, LO:327; no owner ruling | each | MISSING | `--help` says they are unsupported; the docs say otherwise |
| `--clean-css` | DD:449 owner: `compress` covers it | run | REMOVED | `command-line-usage.md:106` still documents it |
| `--ie-compat`, `--insecure` | LO:277, LO:395 say unaccepted | run | QUESTION | Agent judgment (DD:118), not owner words |
| Output file with another extension | `lessc in out` | `out/p.wxss` | WRONG | Ignored: CSS goes to stdout, exit 0 |
| No input / missing input | none | `lessc nofile` | PARTIAL | "no input files" with exit 0; missing `.less` gives raw ENOENT |
| Colour control | `command-line-usage.md:98` | redirected stderr, `NO_COLOR=1` | PARTIAL | Colours and hyperlinks are still written; `--no-color` works |
| **Source maps** | | | | |
| Mapping positions; inline, URL, rootpath, include-source, API forms | `usage/sourcemaps.md`, DD:237 | trace-mapping on nested, compressed, imported, mixin, banner | WORKS | |
| `lessc --source-map` into another folder | LO:432 "path from the sourcemap output file to the base directory" | `lessc --source-map src/main.less dist/main.css` | WRONG | `sources` is `main.less`, should be `../src/main.less`; dev tools cannot find the file |
| `--source-map-basepath=` relative | LO:446 `less-files/` | `--source-map-basepath=src` | WORKS | Read from the working directory; a source outside it is a `../` path (`packages/jess/test/sourcemap.test.ts`) |
| `sourceMap.outputFilename` | LO:418 | API | PARTIAL | Ignored; the real key is `sourceMapFilename` |
| **Plugins** | | | | |
| `@plugin` function plugins | DD:449 owner | Deno, scope, npm names, options, modern mode | WORKS | |
| `tree.Expression` returned from an `@plugin` function | DD:449 | list of two dimensions | WORKS | Prints `1px 2px`; a comma list and nested lists too, and a plain JavaScript array is a comma list (`packages/jess/test/less/plugin-values.test.ts`) |
| `render({plugins:[…]})` | DD:449 | function plugin | PARTIAL | The same tree nodes, factories, conversions, `this.context` and `less.logger` as `@plugin` (`packages/jess/test/less/plugin-values.test.ts` runs both ways). Missing in both: built-in functions read with `functionRegistry.get` during `install()`, `tree.X.prototype.type`, `Color.toHSL`. A plugin that uses one of these can fail |
| Visitor, pre/post-processor, file-manager plugins | DD:449 owner: "Visitors: never" | real clean-css, autoprefix, npm-import, glob plugins | REMOVED | Clear message naming the replacement |
| `@use` of `.mjs`, `.ts`, `.json` | `features/use.md` | each | WORKS | |
| `@use` of a CommonJS file exporting functions | none | `module.exports = {tw(){}}` | QUESTION | `internal/unknown … not a supported stylesheet value` at 1:1 |
| **Remote imports** | | | | |
| Off by default | DD:451 (A13), owner 2026-10-04 | URL imports without the plugin | WORKS | Stays a CSS `@import`; `(inline)` says only "Import not found" |
| `@jesscss/plugin-remote-import` allow list | DD:451 | real https fetches via `styles.config`; http, unlisted host, 404 optional | WORKS | |
| **`styles.config`** | | | | |
| Lookup, `.mjs/.js/.cjs/.json`, `output`, `searchPaths`, `language.less.math/unitMode/moduleMode/globalVars` | DD:244 | `lessc` | WORKS | `.ts` needs `typescript` installed |
| Explicit option beats the config | DD:238 (O13) | `--math=always` over `language.less.math:'parens'`; `--unit-mode=preserve` over `'loose'`; `--module-mode=auto` over `'modern'` | WRONG | The config wins in `language.less`: still `1 + 1`, `2px`, unevaluated `darken()` |
| `compile.mathMode` | DD:238 | `compile:{mathMode:'parens'}` | WRONG | Ignored: `1 + 1` → `2` |
| `language.less.rewriteUrls/rootpath/urlArgs` | same | all three set | WRONG | Ignored: `url(i.png)` unchanged |

## Not tested
Angular; Parcel, Grunt and esbuild Less plugins (Parcel and Grunt source read only); a real browser (jsdom only); Windows; `less-loader` older than 13; the `lint` command of the `jess` CLI; whether the unmerged less.js branches still work.

## Sources covered
`usage/*` (all 13 files), `home/*`, `tools/{editors-and-plugins,plugins,frameworks-using-less,third-party-compilers}.md`, `guis-for-less.md`; `shared/04-guides/01-migrating-less-4-to-5.mdx`; `less/features/{expose,plugins,use}.md`; `packages/less/` `V5-STATUS.md`, `README.md`, `package.json`, `lib/`, `bin/lessc`, `options.d.ts`; the ledger rows cited above; vite/rollup/plugin-js/plugin-remote-import READMEs.

Partly or not covered: `tools/{online-less-compilers,ports}.md` (link lists, headings only); the repo root `README.md` (compared, examples not all run); R8 spec (first 200 lines and the bundler section); `shared/02-Language/14-modules-and-imports.mdx` (part).
