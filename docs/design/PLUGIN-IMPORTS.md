# How plugins find and load imports: audit

Status: audit only. No change to the hooks is decided.

Owner, 2026-12-24, verbatim: *"audit the fucking plugin's feature set and tests
BEFORE deciding what can be simplified"*. Earlier the same day: *"make sure you're
reasoning about Jess's plugin system in general and if it's the right shape and
supports Less to install the plugin it needs into the Jess system. Don't hack
something into Less on top of it"*; *"we want good abstract plugin shapes that are
sensical and intuitive without being over-complex"*; the design must support
*"deciding to expand the search to more file types, or resolving `foo.scss` to
`_foo.scss` or resolving a folder to `index.scss`"*; and, of partials and index
files, *"Less doesn't resolve names like that"*.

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
