# How plugins find and load imports: audit

Status: audit, and a proposal at the end that is not decided or built.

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

"Runs" below means run on 2.0.0-alpha.38, not only read in the code.

## What each hook does

| Hook | Job | Implemented by |
|---|---|---|
| `expandImport` | The names a language tries. Asked of the importing file's language only. | Less, SCSS |
| `canResolveImport` | Opt in to loading a URL, or refuse it with a reason, before anything else runs. Told whether the import must load. | remote-import |
| `resolve` | Rewrite or add paths. A chain: each plugin gets the last one's answer, the importing language first. | `AbstractPlugin` (folder, then search paths), Less and SCSS (`#less`, `#sass/…`), Less again (packages), node-modules |
| `locate` | Pick the one that exists. First answer wins. | `AbstractPlugin` (disk), remote-import |
| `getSource` | Read it. Asked of the plugin that located it, else the first plugin that can read. | `AbstractPlugin` (disk), remote-import |

The same path lookup serves `@import`, `(inline)`, `@use`, `@compose`, `@plugin`,
`data-uri()`, the image functions and the entry file.

## Features, and what protects them

| Feature | Runs | Test |
|---|---|---|
| Less: `foo.less`, then `foo` | yes | `path-resolution`, `resolver` |
| Less does not find `_foo.less` or `foo/index.less` | yes | none |
| SCSS: `foo.scss`, `_foo.scss`, `foo/index.scss`, `foo/_index.scss`; `foo.scss` finds `_foo.scss` | yes | the name list only (`resolver`), plus the Bootstrap and Foundation corpora |
| SCSS partials and index files in a load path | yes | the resolver's own copy only |
| Importing folder, then search paths, then packages | yes | `path-resolution` |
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

## What does not work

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
- The features marked "none" or "only" need tests before anyone changes this code.

## What Less 4.x plugins need

Read from their source and from Less 4.9.1's `import-manager`, `environment` and
`file-manager`. Today every one of these is refused at `less.FileManager` or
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

Function plugins (`functions.add`) work today and must keep working. Visitors,
pre-processors and post-processors stay refused (ledger A12).

## Proposal: one rule, no new hook

**A plugin that claims an import goes first.**

`canResolveImport` already receives the import as written and the importing
folder, but is asked only about URLs. Ask it about every import. The plugin that
says yes gets the first `resolve` and the first `locate`, and supplies the text, as
the locating plugin does now. What it does not locate continues down the usual
path. The names to try still come only from the importing language, so an alias in
a `.scss` file finds `_foo.scss` and one in a `.less` file does not.

`resolve`'s own comment already promises `@/alias`; this makes it true.

Tried as a throwaway patch of about 15 lines in `Context._getPath`:

- Worked with it: the real `less-plugin-npm-import` and `less-plugin-glob`, a file
  manager shaped like Vite's, aliases in Less and SCSS (partials and index files
  included), text supplied for a file on disk, and a URL rewritten to a package.
  `less-loader` and Vite themselves were not run.
- Of 1,334 core, remote-import, node-modules and import tests, one failed: it
  counts claims, and the patch asked twice. A real version asks once.

The Less 4 compatibility plugin then turns each file manager into one Jess plugin,
and `less` only exports the `FileManager` class they extend.

### What it must handle

- **Web URLs.** Vite's manager claims everything, so
  `@import "https://fonts.googleapis.com/css2?…"` became an error in the trial. The
  compatibility plugin never claims `http:`, `https:` or `//`; remote imports stay
  behind their allow list.
- **`@plugin`.** A stylesheet that uses `@plugin` compiles in the sandbox, which a
  file manager from the host process cannot enter. Unsolved.

### Simplifications the audit supports

1. Remove the Less plugin's own package lookup and its test-only path. The
   node-modules plugin does the same job. It needs that plugin to see the bare
   name, so it is a separate step after the rule above, and it would also let SCSS
   import from packages.
2. Keep `locate` and `getSource` separate. Remote imports are located without a
   request, which a test pins, and import-once checks the location before reading.

### Separate fixes

- `locate` must skip folders.
- The result must list the imported files.
- Tests for the features marked "none" or "only", before any of this.
