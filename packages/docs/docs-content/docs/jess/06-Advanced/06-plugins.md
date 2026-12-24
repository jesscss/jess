---
title: "Writing a plugin"
sidebar_label: Plugins
audiences:
  - jess
origin: jess
---

Jess does not (yet) have a formally-specified plugin API. This page documents the
**de-facto shape** that the built-in plugins actually use, so you can write one in
the same style. Two capabilities are covered:

1. **Registering a language / dialect** — teach the compiler to handle a file
   extension.
2. **Extending parsing and resolution** — bring a parser, register functions, and
   customize how imports are found.

:::note Scope
This page intentionally covers the public language, parser, resolution, and
lifecycle surface. Core has no generic legacy-tree visitor hook. The deprecated
Less 4.x visitor ABI, where needed, is owned exclusively by
`@jesscss/plugin-less-compat`; it is not a Jess plugin interface or AST-v2
extension API.
:::

## The shape of a plugin

A plugin is an object that implements the compiler's plugin interface. The built-in
plugins extend `AbstractPlugin` from `@jesscss/core` (which supplies a default
`resolve`, joining paths) and are exported as a small factory function. You pass instances to the compiler through the `plugins` option:

```ts
import { Compiler } from 'jess';
import lessPlugin from '@jesscss/plugin-less';

const compiler = new Compiler({
  compile: {
    plugins: [lessPlugin()]
  }
});
```

The fields and methods the compiler looks for:

| Member | Purpose |
| --- | --- |
| `name` | Identifier for the plugin, e.g. `'less'`. |
| `supportedExtensions` | Extensions this plugin can parse, e.g. `['.less']`. |
| `safeParse(filePath, source, opts)` | Parse a file once, returning a canonical document result plus diagnostics (never throws). |
| `expandImport(importPath, currentDir)` | Turn an import specifier into candidate paths. |
| `resolve(path, currentDir, searchPaths)` | Map a specifier to absolute path(s). |
| `locate(candidates, currentDir)` | Answer with the candidate this plugin supplies, or `null`. |
| `getSource(absolutePath)` | The text of a file this plugin located. |

## 1. Registering a language / dialect

The built-in `@jesscss/plugin-jess` owns `.jess` and is registered by `Compiler`
by default. A custom dialect uses the same explicit extension ownership:

To actually compile that language, a plugin declares which extensions it owns and
provides a `safeParse` method. The compiler selects a plugin for a file by matching
`supportedExtensions` against the file's extension:

```ts
import { AbstractPlugin } from '@jesscss/core';

export class MyPlugin extends AbstractPlugin {
  name = 'my-lang';
  supportedExtensions = ['.mylang'];

  safeParse(filePath: string, source: string) {
    // ...parse once through the dialect grammar, returning a Stylesheet and diagnostics
  }
}
```

`safeParse` returns a result object rather than throwing. Its document is the
canonical AST v2 `Stylesheet` (omit it when parsing failed):

- `document` — the parsed `Stylesheet` root.
- `dialectDefaults` — an optional readonly set of evaluation defaults proposed
  by the dialect for this document. They apply to this document only, under the
  settings that cover it and the compiler's own options.
- `errors` — an array of error diagnostics; a non-empty array aborts compilation of
  the file.
- `warnings` — non-fatal diagnostics (for example deprecation notices).

Older plugin examples used `{ tree: Rules, errors, warnings }`. That is legacy
tree terminology, not the AST v2 contract, and must not be copied into a new
plugin or adapter. `Context` remains the dispatcher that calls the installed
plugin's parse and import-resolution methods; this change does not create a
second loader or resolver path.

## 2. Extending parsing and resolution

The Less and SCSS plugins are the full-featured examples. Each one:

The public direction for every dialect, including Less, is direct Parseman
grammar reduction to `Stylesheet` through its package `parse()` operation. A
CST may still be exposed for explicit language-service/document use, but it is
not an AST bridge or a production parser route.

That is the important boundary for dialect plugins: a language front end owns
syntax and import conventions, then hands the compiler the same canonical
stylesheet document every other dialect hands it. Jess is designed as a common
stylesheet runtime in that sense, not as a set of parallel compilers with
parallel output semantics.

**Customizes import resolution.** `expandImport` turns a bare specifier into the
candidate filenames to try (e.g. `foo` → `./foo.less`), and `resolve` maps
specifiers to concrete paths. A plugin whose sole job is resolution can implement
just these — `@jesscss/plugin-node-modules` implements `import()` to load npm
packages and is composed alongside a language plugin:

```ts
const compiler = new Compiler({
  compile: {
    plugins: [lessPlugin(), nodeModulesPlugin()]
  }
});
```

**Supplies a file.** The disk is only the fallback. A plugin that supplies files
itself implements `locate` and `getSource` together: `locate` answers with the path it
has text for, and `getSource` returns that text. It wins over a file on disk wherever
it is in the list, and the path needs no file on disk at all. When no plugin parses the
path's extension, the text is parsed in the language of the document that imports it. A
path that no plugin's `locate` answers for is looked up on disk and read from there. So a
plugin with only `locate` names a file that is read from disk, and a `getSource` without a
`locate` is never called. A plugin that does its
own lookup can use the same functions: `resolvePaths`, `locateFile` and
`readSourceFile` from `@jesscss/core`.

Plugins are consulted in order, so a resolution-only plugin can extend how another
plugin's language finds its imports.

## Options

Give your factory an options object and fold unset values from a single defaults
object, so the CLI and the programmatic API can share one source of truth (the Less
plugin exports `lessPluginDefaults` for exactly this reason):

```ts
const myPlugin = (opts = {}) => new MyPlugin(opts);
export default myPlugin;
```

If those defaults affect evaluation, return a frozen readonly projection as
`dialectDefaults` on each successful parse result. Do not mutate `Context` from
`setContext`; Context resolves each document's policy once, from that document's
own `dialectDefaults`, so a file keeps your language's defaults whichever file
imports it. When the host passes `sourceOptions` to `safeParse` (the settings
that cover that file, already worked out for your language: its
`styles.config` files merged under the settings passed to the compiler, `compile`
settings under `language.<your language>`), read them over the factory's
options: they win where they set a value. `sourceConfigFile` names the `styles.config` they
came from, so an invalid value it set can name that file.

A plugin that exposes `ownSettings` (the options it was built with, such as
`lessPlugin({ strict: true })`) hands them to the host as the lowest place those
settings come from, under `compile`. A host that implements `sourceOptions`
must pass the parsing plugin's `ownSettings` as its third argument,
`pluginSettings`, and resolve them with the rest, so that the most specific
place that sets `strict` decides it. A host that drops them loses the
plugin's own `strict`.

Give the plugin a `valueEvaluator` (built with `buildEvaluator`) for your
language's built-in functions and value semantics. Each document is evaluated
with its own plugin's evaluator, so a `.less` file imported by a `.jess` file
still has the Less functions, and a `.jess` file imported by a `.less` file
does not.

## Bundler integration

Bundler plugins are thin wrappers around the compiler rather than compiler plugins.
`rollup-plugin-jess`, for example, creates a `Compiler` and calls
`compiler.renderString()` in Rollup's `transform` hook — a useful pattern if you
need to integrate Jess with another build tool.
