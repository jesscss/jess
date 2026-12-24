# How plugins find and load imports

Owner, 2026-12-24, verbatim: *"in terms of file manager, make sure you're reasoning
about Jess's plugin system in general and if it's the right shape and supports Less
to install the plugin it needs into the Jess system. Don't hack something into Less
on top of it"* and *"we want good abstract plugin shapes that are sensical and
intuitive without being over-complex"*.

The shape below is the agent's design under that guidance.

## What is wrong today

One import goes through five hooks: `expandImport`, `canResolveImport`, `resolve`,
`locate`, `getSource`.

- `resolve` is a chain, and the importing language's plugin goes first. It makes
  every candidate absolute, so the next plugin is handed
  `/project/src/@/theme.less`, never `@/theme.less`. The alias the interface's own
  comment gives as an example cannot be written. Neither can `~pkg/theme.less`.
- A plugin that supplies a file (`virtual:theme`) through `locate` and `getSource`
  is never asked, unless it also implements `canResolveImport`.
- Every plugin extending `AbstractPlugin` carries its own copy of disk lookup, and
  the Less plugin has a second copy of the package lookup that
  `@jesscss/plugin-node-modules` owns.

## The shape

Two hooks, as in Rollup, Vite and Sass importers:

```ts
interface ImportRequest {
  /** The import as written: `@/theme`, `~pkg/x.less`, `./a`. */
  specifier: string;
  /** The names the importing language tries for it, in order: `a.less`, `a`. */
  candidates: readonly string[];
  /** The file the import is written in, when it has one. */
  importer?: string;
  /** The folder relative paths start from. */
  directory: string;
  searchPaths: readonly string[];
  /** The import can never stay a CSS `@import`. */
  mustLoad: boolean;
}

/** Which file this import names, or null to let the next plugin answer. Throw to refuse it. */
resolve?(request: ImportRequest): string | null | Promise<string | null>;

/** The text of a file this plugin resolved. Without it, the file is read from disk. */
load?(file: string): string | Promise<string>;
```

- **The first plugin to answer wins, in list order.** Nothing is chained.
- **The plugin that resolved a file loads it.**
- **Disk lookup is one ordinary plugin**, and package lookup is another
  (`@jesscss/plugin-node-modules`). Both sit after the plugins a user or a host
  configures, disk first. No other plugin looks on disk.
- **A URL nobody resolves stays a CSS `@import`**, or is an error when it must
  load. Disk and package lookup never answer for a URL, so nothing is fetched
  without a plugin that opts in (ledger A13).
- `expandImport` stays: which names `foo` stands for is the language's knowledge.
  `canResolveImport`, `locate` and `getSource` are removed, with no aliases.

An alias plugin is then one method:

```js
const alias = {
  name: 'alias',
  resolve: ({ specifier }) => specifier.startsWith('@/') ? path.join(src, specifier.slice(2)) : null
};
```

## What uses it

| Plugin | `resolve` | `load` |
|---|---|---|
| disk | first candidate that exists, in the folder and then the search paths | default |
| node-modules | package lookup | default |
| remote-import | an allowed https URL; refuses the rest as today | fetch |
| Less, SCSS | the modules they provide (`#less`) | default |
| Rollup and Vite plugins | the bundler's own resolver, so its aliases work | default |
| less-compat | the file managers installed into it | the text they returned |

## Less file managers

Nothing is added to the `less` package but the export. `@jesscss/plugin-less-compat`
is already the Jess plugin that a Less 4 plugin is installed into, so
`pluginManager.addFileManager()` gives it one more import source, and its `resolve`
asks the installed managers, the last one added first, as Less 4 does.

`FileManager` is the base class Vite and `less-loader` extend. It carries only what
they use: `supports`, `supportsSync`, `loadFile`, `loadFileSync`, `isPathAbsolute`,
`tryAppendExtension`. A manager that fails with Less's `File` error has not found
the file, so the next plugin is asked.

Visitors, processors and the full `less.tree` stay refused (ledger A12).
