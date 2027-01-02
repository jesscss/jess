# How plugins find and load imports: audit

Status: audit (of 2.0.0-alpha.38), then what was built on it.

Owner, 2026-12-24, verbatim: *"audit the fucking plugin's feature set and tests
BEFORE deciding what can be simplified"*. Earlier the same day: *"make sure you're
reasoning about Jess's plugin system in general and if it's the right shape and
supports Less to install the plugin it needs into the Jess system. Don't hack
something into Less on top of it"*; *"we want good abstract plugin shapes that are
sensical and intuitive without being over-complex"*; the design must support
*"deciding to expand the search to more file types, or resolving `foo.scss` to
`_foo.scss` or resolving a folder to `index.scss`"*; and, of partials and index
files, *"Less doesn't resolve names like that"*. And on the order of work: *"you need
to maintain what is supported by the LANGUAGE, and what is needed by languages and
Less 4.x plugins today, and then based on THAT you can propose API
simplifications"*.

"Runs" below means run on 2.0.0-alpha.38, not only read in the code. The "Test"
column is up to date.

## What each hook does

| Hook | Job | Implemented by |
|---|---|---|
| `expandImport` | The names a language tries. Asked of the importing file's language only. Now `tryImport`, below. | Less, SCSS |
| `canResolveImport` | Opt in to loading a URL, or refuse it with a reason, before anything else runs. Told whether the import must load. | remote-import |
| `resolve` | Rewrite or add paths. A chain: each plugin gets the last one's answer, the importing language first. | `AbstractPlugin` (joins the folder, then search paths), Less and SCSS (`#less`, `#sass/…`), Less again (packages), node-modules |
| `locate` | Pick the one that exists. First answer wins, in the order the plugins are listed, then the disk. | remote-import, Less (what its file managers supply) |
| `getSource` | Read it. Asked of the plugin that located it, else read from disk. | remote-import, Less |

Until this work every plugin inherited the disk's `locate` and `getSource` from
`AbstractPlugin`, so the first one listed was the disk, before any plugin after it.

The same path lookup serves `@import`, `(inline)`, `@use`, `@compose`, `@plugin`,
`data-uri()`, the image functions and the entry file.

## Features, and what protects them

| Feature | Runs | Test |
|---|---|---|
| Less: `foo.less`, then `foo` | yes | `path-resolution`, `resolver` |
| Less does not find `_foo.less` or `foo/index.less` | yes | `import-names` |
| SCSS: `foo.scss`, `_foo.scss`, `foo/index.scss`, `foo/_index.scss`; `foo.scss` finds `_foo.scss` | yes | `import-names`, plus the Bootstrap and Foundation corpora |
| SCSS partials and index files in a load path | yes | `import-names` |
| Importing folder, then search paths, then packages | yes | `import-names`, `path-resolution` |
| Nested imports start from their own file | yes | `path-resolution` (8 tests) |
| Less package file, and package `main` | yes | `path-resolution`, `context-resolution` |
| `#less`, `#sass/…` provided and trusted by their plugin | yes | `provided-builtin-modules`, `lazy-dialects` |
| `@plugin "p"` finds `p.js` | yes | `plugin-diagnostics` and the corpus |
| JSON through `@use` | yes | `context-module` |
| A file is parsed by its own extension | yes | `import-dialect-by-extension` |
| A URL nobody claims stays a CSS `@import`, and `resolve` is never called for it | yes | `import-at-rule` |
| A URL that must load and is unclaimed is an error | yes | `import-at-rule` |
| A remote file's own imports stay on its host | yes | `import-at-rule`, `remote-imports` |
| A URL keeps its query and is read only by the plugin that located it | yes | `import-at-rule` |
| One plugin rewrites a URL into a package path and the next resolves it | only when it is listed before node-modules; not in the default compiler | `context-resolution` |
| A plugin may answer asynchronously | yes | `path-resolution` |
| A plugin's read failure is reported at the import | yes | `public-api-contract` |
| A plugin can supply a file that is not on disk | yes, when the name does not look like a URL | `import-at-rule` |
| A plugin can supply a file that is also on disk, wherever it is listed | since this work | `context-module` |
| Less 4 file managers load a Less document's imports | since this work | `file-managers` |

## What did not work

Fixed by what is described below: the first four rows, the first for Less file
managers only.

| Gap | Cause |
|---|---|
| A plugin never sees the import as written | The importing language goes first in `resolve` and makes every path absolute. An alias plugin can only patch the absolute path. |
| A plugin cannot supply the text of a file that is also on disk | The language's own disk lookup answers `locate` first. |
| A folder counts as a file | `locate` uses `existsSync`. A folder `foo` beside the file hides `foo.less` in a search path. |
| The result never lists the imported files | `loadedUrls` is always empty. |
| SCSS cannot import from a package, partial or not | node-modules adds only `.less`, and is handed absolute paths. |
| `.jess` `@-import "a"` does not find `a.jess` | The Jess plugin has no `expandImport`. Not known to be intended or not. |
| `@import "a.less?v=1"` is not found | The query is dropped only after the file is located. Not known to be intended or not. |

The first, second and fourth are what Vite's built-in Less support and
`less-loader` need.

## What the audit says about simplifying

- All five jobs are used, and tests pin `canResolveImport` as separate from
  `resolve`, and `resolve` as a chain. Folding hooks together or letting the first
  answer win breaks tested behaviour.
- The order cannot simply be reversed. If packages were asked before the
  importing folder, a package would hide a local file of the same name, which
  `path-resolution` forbids.
- Real duplication: package lookup exists in both the Less plugin and
  node-modules, and the Less plugin carries a test-only path
  (`@less/test-import-module/`).
- The features no test covered got one (`import-names`) before this code changed.

## What Less 4.x plugins need

Read from their source and from Less 4.9.1's `import-manager`, `environment` and
`file-manager`. On alpha.38 every one of these is refused at `less.FileManager` or
`pluginManager.addFileManager()`.

| Plugin | Claims | Then |
|---|---|---|
| `less-plugin-npm-import` 2.1.0 | names starting `npm://` | finds the package file, reads it with Less's own `loadFile` |
| `less-plugin-glob` 3.0.0 | names containing `*` | returns text it made (one `@import` per match); the name is not a file |
| Vite's built-in Less | every name | aliases and packages, else Less's own `loadFile` |
| `less-loader` 13.1.3 | names by its own rules | webpack's resolver, else Less's own `loadFile` |

What they share:

- `supports(name, directory)` gets the name **as written** and the importing folder.
- The manager added last is asked first, before the disk. The one that says yes
  owns the import.
- `loadFile` returns the text and the file's name together. That name is the
  import-once identity and the base for nested imports.
- They extend `less.FileManager`, whose `loadFile` looks in the importing folder,
  `paths`, then packages.
- `less-loader` also reads and reassigns `pluginManager.fileManagers` and
  `installedPlugins`, and both tools read `result.imports`.

Function plugins (`functions.add`) work today and must keep working. Visitors
and pre-processors stay refused (ledger A12). Post-processors run on the finished CSS:
core's `postProcessCss`, which the Less plugin answers from its `plugins`.

## What was built: the Less plugin fulfils its own imports

Owner, 2026-12-24, verbatim: *"plugins should be able to do whatever they want.....
so the Less plugin should be allowed to delegate support whatever less-loader wants
to do"*; *"plugins are allowed to "fulfill" the request. there's no requirement that
Jess loads off disk, that's just the fallback/default behavior"*; *"there's a method
that's use to "fulfill" the request after the file is resolved"*; *"that's part of
the plugin design. It could just be that the Less plugin doesn't implement it"*.

It is that. There is no new hook and no new option. The Less plugin already took
Less 4 plugins in its `plugins` option and installed them; now it also uses the file
managers they add, in the hooks it already had:

| Hook | What the Less plugin does in it |
|---|---|
| `prewarm` | Installs `plugins`, before the entry is parsed: `less-loader` reads what its plugin set up also when the entry does not parse. |
| `setContext` | Registers the functions they added, as before. |
| `canResolveImport` | Says yes to a name that looks like a URL (`npm://pkg`) when a file manager supports it. |
| `tryImport` | The names Less tries, below. |
| `resolve` | Asks the last added file manager that supports the name **as written**, and awaits its `loadFile`. The file it names, made absolute from the importing folder, is the only path. When no manager supports the name, or it is not found, the paths and packages, as before. |
| `locate` | The file a manager supplied for this import. Else nothing. |
| `getSource` | The text the manager supplied. |

- That absolute file is the import-once identity, the base of nested imports and
  what `loadedUrls` lists.
- A manager is never asked about `http:`, `https:` or `//` names, or a module the Less
  plugin provides (`#less`). Of another language's imports it is asked only about names
  that look like a URL (`npm://pkg`).
- Its file keeps the name it gave, `?` and `#` included (`w?/*.less`), and is parsed in the
  importing document's language when no plugin parses its extension (`common/**`), the rule
  a URL without an extension already had.
- A result without `filename` or `contents` is an error at the import.
- "Not found" is a rejection with the `type` `less.FileManager` and `less-loader`
  use, Node's `code`, or the message of either when the `code` is missing: errors
  lose it between Vite's threads. Any other rejection is reported at the import with
  the manager's reason, also for `(optional)`.

### The disk is the fallback

`Context` looks on disk once, after every plugin's `locate` has answered nothing, and
reads from disk what it found there, or what a plugin with no `getSource` located. `AbstractPlugin` keeps only `resolve`. So a
plugin that supplies a file wins over the disk from any place in the list, and the
Jess, Less, SCSS, CSS, JS, node-modules and compat plugins have no disk lookup of
their own. The three functions behind it, `resolvePaths`, `locateFile` and
`readSourceFile`, are exported; `less.FileManager` and the Less plugin use them.

### Supplied text belongs to one import of one compile

- `resolve` stores the text, `locate` answers for it once, `getSource` gives it. An
  import that no manager loaded is not answered for, so its file comes from disk.
- One compile keeps a document per path **and** plugin that located it, so the disk's
  file and a supplied one of the same path are not taken for each other. A file is
  still imported once by its path, whoever supplied it.
- `LessPluginResolver` makes a Less plugin with `plugins` for each compile and does not
  keep it, so compiles share neither managers nor text, one after another or at the
  same time, and a watch session holds nothing of the builds before. The `less`
  package makes one for each render too. Only a host that gives one
  `lessPlugin({ plugins })` object to `@jesscss/compiler`'s own `Compiler` for several
  compiles at once would mix them: it has to make one for each.

Two fixes in core, for every plugin: `locate` skips folders, and
`RenderResult.loadedUrls` lists the files the render read: imports, data and script
modules, `@plugin` scripts, and the files of `data-uri()` and `image-size()`. What a
script loads itself is not in it.

### `less.FileManager`

Only what the four plugins use:

| Member | Used by |
|---|---|
| the class: `extends`, or `new` as a prototype | Vite and `less-loader`; the two npm plugins |
| `loadFile` (importing folder, then `paths`) | Vite and `less-loader` through `super`, `less-plugin-npm-import` through the prototype |
| `supports` | the default for a manager that has none; all four have their own |
| `isPathAbsolute` | `less-plugin-glob`, `less-loader` |
| `tryAppendExtension` | `less-loader`; `less-plugin-npm-import` replaces it |

It does not look in packages: the Less plugin does, after a manager finds nothing.
The `Sync` methods are not there, as Jess loads every import asynchronously. On the
plugin manager, `addFileManager` is used by all four, and `less-loader` reads and
replaces `fileManagers` and `installedPlugins`, and sets `webpackLoaderContext` for
the plugins after it. `getFileManagers` completes the pair.

### Which plugin takes them

`lessPlugin({ plugins })`, because it loads the imports. `lessCompatPlugin({ plugins })`
installs function plugins beside it and parses no stylesheet, so a file manager added
there would never be asked: it is refused with an error that names the other.

### `@plugin` in the stylesheet

A compile that reaches an `@plugin` script runs again, whole, in the Deno sandbox,
with its options sent as data. Functions need the sandbox; file managers need the
process they were made in (Vite's holds its resolver, `less-loader`'s its webpack
context). So each stays with what it needs:

| A plugin in `plugins` | In a stylesheet with `@plugin` |
|---|---|
| adds no function | stays in the host process; its file managers answer from there. One that adds nothing goes along when another adds a function, which may read what it set |
| adds a function | is made again in the sandbox, as before, and refused when it cannot be; its file managers answer from the host too |

For each import the sandbox asks the host over the pipe it already has
(`host-file-managers.ts`; `askHost` in `engine-runtime.ts`), and the host asks its file
managers. The answer is the file's name and text, or an error.

**What the host hands over.** Owner, 2026-12-26: *"file loaders should be able to load
from the sandboxed arena that we've defined"*, and *"you just have to prove that we
cannot load a protected, say, system file contents"*. A file manager runs in Node and
can open anything, and a script in the sandbox can send the question itself, with any
name. So the host checks the file it got, not the name it was asked for: the text goes
over only when the file is inside the `--allow-read` list of that same process, as
written or by its real path. Anything else is an error that names the folders.

A name can mean two files, and then neither is handed over unless both are inside:

- `link/../x`: the system follows the link before the `..`, and joining paths does not.
  A `folder/..` inside a name is dropped before a file manager sees it, and both files
  the rest can mean have to be inside.
- a relative name in the answer: from the importing folder, or from the process's own
  folder, which Less 4's file manager can mean.
- a `file:` URL in the answer is the file it names.

A script can still tell from the error whether a file outside exists, not what it holds.
A message that is not a well-formed question is ignored. A link
inside those folders that leads out of them stays readable, as Deno leaves it
(DENO-SANDBOX-COMPILE.md §8.3). `file-managers.test.ts` holds the proof, for a file
outside the project and for `/etc/passwd`, by absolute and relative names, through a
link, a URL and the process's folder, and for a script that asks for itself.

A file manager that gives a wrong name for its text can still pass text over, as it can
in any compile: it is code the project chose to run in Node.

**Plugins that change the finished CSS.** They run after the sandbox has answered, in
the user's process (`SandboxedCss` in `sandbox-route.ts`). The sandbox leaves its CSS
and map, and nothing these plugins make goes back in. Asking for it during the render,
as a file manager is asked, handed a script any file the plugin reads: `clean-css`
puts the file of an `@import` in the CSS it returns. `post-processors.test.ts` holds
the proof. What such a plugin reads can still be in the compile's output, as it is when
the same tool runs on the CSS afterwards.

## Which plugin answers (2026-12-27, built)

Owner, 2026-12-27, verbatim: *"it's tried with a .less extension AFTER its tried as a
.txt extension, IF its in the context of a .less file ... so it tries .txt first, then
.txt.less"*; *"basically, Jess's system would be: 1. Look for a .txt plugin 2. One is
not found, so ask the "hosting" (caller) plugin if it wants to handle it. If so, great,
if not error"*; *"So Jess should orchestrate it, not the Less plugin"*; *"it's that the
import is FROM .less, so it gets the first OPPORTUNITY, then the rest in plugin order"*;
*"it gets the first opportunity AFTER Jess asks the list for .txt support"*; *"Think
about this holistically. 2 plugins may handle .txt so it can't change behavior if Less
was loaded in a different order"*; *"so probably plugin architecture needs to change"*.

### What was wrong

`Context` picked a plugin in several places, each with its own order:

| Question | Where | Order then | Follows the list position of the importing language |
|---|---|---|---|
| Who rewrites the path | `_getPath`, `resolve` | importing plugin, then the list | no |
| Who supplies the file | `_getPath`, `locate` | the list | **yes** |
| Who parses it | `findParserPlugin` | the list, by extension; then an extension list written in core | **yes** |
| Who loads a script module | `getModuleUncached` | the list, by extension | **yes** |
| Who checks a module's settings | `validateModuleConfig` in `serialize.ts` | the list, by the extension in the *written* name, so none for `@use "./x"` | **yes** |

Core also never says what was written, so the Less plugin inferred it from the last
path it was handed, and knew an import was its own by remembering a list between calls.

### One order

Every question is asked of the importing document's plugin first, then of the others in
the order they are listed. Where the importing language is in the list then never
changes a result. The list orders only the other plugins among themselves, which is the
user's choice.

### Two questions, two hooks

Owner, 2026-12-27, verbatim: *"One is to ask plugins, "do you support this extension" and
one is kind of "do you want to TRY to support this extension""*; *"the Less plugin would
need to know which question it's being asked before trying to append .less"*.

- **"Do you support `.txt`?"** is `supportedExtensions`, a list `Context` reads. No plugin
  code runs, so nothing can add `.less` here.
- **"Do you want to try `theme.txt`?"** is a call, `tryImport(request)`. The
  answer is the names to try, or nothing for no. Less answers `theme.txt`,
  `theme.txt.less` when `importer` is `less`. It replaces `expandImport`, which returned
  the same names but was called before anyone was asked about support.

### What each language needs (audit, 2026-12-27)

Owner, 2026-12-27, verbatim: *"i will not allow you to build this until you audit .css /
.scss / .jess and reason around the best shape / best DX that supports all of them"*.

Run on dev `7adcd93b5`, before this was built: 20 names in every import form of every language, the `.scss`
rows also in dart-sass 1.101.7. "Own" is the importing language's extension.

| Written | `.less` | `.scss` now | dart-sass | `.jess` | `.css` |
|---|---|---|---|---|---|
| `foo` | `foo.less` | `foo.scss`, `_foo.scss`, `foo/index.scss`, `foo/_index.scss` | the same, and `foo.css` | nothing: an error | never loads |
| `foo.<own>` | as written | as written, `_foo.scss` | the same | as written | stays |
| another language's (`foo.scss` from `.less`) | as written, no partial | as written | not supported | as written | stays |
| `foo.css`, `@import` | stays | stays | stays | stays (`@import` is CSS) | stays |
| `foo.css`, module form | CSS | CSS | CSS | CSS (`@-import`: Less, A21) | none |
| `foo.v2`, for a `foo.v2.<own>` | found | **not found** | found, with partial and index | not found | stays |
| `foo.txt`, for a `foo.txt` | Less | SCSS (since #780) | never looks for it | Jess (since #780) | stays |
| both `foo.txt` and `foo.txt.<own>` | **`foo.txt.less`** | `foo.txt` | `foo.txt.scss` | `foo.txt` | stays |

What follows for the shape:

- **An unfamiliar ending means something else in each language.** Less: the file as written,
  then its own ending. Sass: part of the name, so only its own endings. `.jess`: a file name
  is written in full. One rule in core cannot be right for all three, so it is the
  language's answer, and it has to be names, not a yes: a yes would make Sass read
  `foo.txt`.
- **A language can name a file of another** (Sass's `foo.css`), so the parser follows the
  file that was found, not the plugin that named it.
- `.css` never asks: its imports stay in the output. It is only ever a target.
- `.jess` needs no hook at all. Whether `@-import "foo"` should find `foo.jess` is a
  language question, not part of this.
- `node-modules` adds `.less` to package names whatever the importing language, so a
  package's `.scss` file or partial is not found without its full name. With names decided
  first, it tries the names it is given and knows no language.

### Sass's own loading, case by case

Owner, 2026-12-27, verbatim: *"you audited what NATIVE .scss does too to ensure how we are
loading it is correct?"*; and *"sure, build a good DX shape and fix scss loading
behavior"*. 58 cases in Jess and dart-sass 1.101.7: 28 agreed before (dev `7adcd93b5`),
37 agree now.

| Sass does | Jess before | Cases | Now |
|---|---|---|---|
| Adds its endings to a name with any other ending: `foo.v2`, `foo.js` | not found | 5 | the same, but `foo.js` and `foo.json` are always a script and a data file (2) |
| Finds `foo.css`, `_foo.css`, `foo/index.css`; `foo.css` before an index, and in its own folder before a load path | not found, or the later file | 4 | the same |
| `@import` prefers `foo.import.scss`; `@use` never sees it | never looks for it | 5 | never looks for it: see below |
| Two files of one rank (`foo.scss` and `_foo.scss`) are an error | takes the first | 5 | takes the first |
| Reads `.sass` | no parser | 4 | an error that says so |
| `@import url(foo)` and `@import "foo" screen` stay CSS | loads the file; an error | 3 | the same |
| `meta.load-css()` | does not parse | 3 | does not parse |
| `pkg:` addresses | an error | 2 | an error |

The third row stays as it is: Sass+ has no import-only files (owner 2026-12-27: "let's not
put it in Sass+").

The fourth cannot be said with a flat list of names. A project
that compiles in Sass never has two such files, so the list stays flat.

Also left, all rare: `@use "foo.css"` takes a load path's `foo.css` before its own folder's
`_foo.css`, because a file another plugin supports is looked for as written first; a `with`
setting for a variable the module only `@forward`s is ignored; and `$a_b` in a `with` does not
reach `$a-b`. npm packages are found from `.less` only.

### One import, start to finish

`Context` asks; a plugin only answers.

0. **Renaming** (2026-12-28): `renameImport(specifier)`, the first plugin that answers. An
   alias has to act before the steps below: applied to the paths `resolve` is given, it
   lost the extension Less adds (`@/theme`), never reached a package (`~pkg/a`), and gave
   one file two paths. The Vite plugin uses it for `resolve.alias`.

1. **A plugin other than the importing language's supports the extension** (and the
   importing language does not): the file exactly as written. A language with no `tryImport`
   also finds its own files this way: it writes every name in full.
2. **Otherwise, or when that file is not there:** `tryImport(request)`, the
   importing language first, then the others in list order. Its names are tried folder by
   folder, as now.
3. **Nothing found:** an error. When no plugin would try it, the file as written is looked
   for, so the error can say that no plugin reads its extension.

The file that was found is parsed by the plugin that supports its extension, the importing
language first; when none does, by the plugin that named it, unless it is a script or JSON.

Finding a name is the same in both: `resolve`, a chain in the one order, given the import
as written (`ImportRequest { specifier, importer }`); then `locate`, in the one order;
then the disk. A plugin that takes a file and cannot parse it reports its parse error:
no other plugin is tried.

Afterwards the document's plugin is the one that parsed it. Whoever needs it, such as the
check of `with (…)` settings, reads it there and does not choose again.

A script or JSON module (`@use "./x.js"`, `@plugin`) and a file a function reads
(`data-uri()`) are named in full: `tryImport` is not asked about them.

Core names no language's extension, only the scripts and JSON it loads itself, and a plugin holds nothing between two calls about
whose import it is.
