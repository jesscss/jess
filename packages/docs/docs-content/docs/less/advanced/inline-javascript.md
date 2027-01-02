---
title: "Inline JavaScript (Deprecated)"
slug: "/advanced/inline-javascript"
audiences:
  - less
origin: less
---

> Inline JavaScript in backticks still works in Less 5, but it is deprecated and will be
> removed in a future version. Every use prints a warning.

It is off by default, as in Less 4. Turn it on with `javascriptEnabled`, and install the
package that runs it:

```bash
npm install @jesscss/plugin-js@alpha
```

```js
await less.render(source, { javascriptEnabled: true });
```

```less
@columns: `Math.max(12, 8)`;
@name: ~`"button".toUpperCase()`;
```

## What the code can reach

In Less 4 this code ran inside Node.js, with your files and environment within reach. In
Less 5 it runs on its own, with no permissions:

- It cannot read or write files, including your project's own.
- It cannot see environment variables, use the network, load modules or start programs.
- `process`, `require` and `Deno` do not exist there, so code that uses them is an error.

It can read the stylesheet's variables, as before: `@{name}` inside the backticks, or
`this.name.toJS()`. Whatever one expression defines globally, later ones can call.

In a custom property (`--x: ...`), backticks are plain text.

## What to do instead

**Use a plain Less expression or function** when the value can be expressed in Less:

```less
@columns: max(12, 8);
@version: "2026-03";
```

**Load a JavaScript module with `@use`** when JavaScript is unavoidable. Less
derives the namespace from the file name and makes exported functions available
through that namespace:

```less
@use "./asset.js";

.build {
  version: @asset.version();
}
```

[Writing functions in JavaScript](../features/javascript-functions.mdx) covers what a function
receives and returns.

Local or package JavaScript and TypeScript modules run through the opt-in
`@jesscss/plugin-js` Deno sandbox. Scripts cannot read outside the configured
root, access environment variables, or use the network unless policy allows it.
Use `@plugin` only for legacy Less plugin modules; it is deprecated in favor of
`@use`.

To disable executable script modules entirely, use `disableScriptModules` (this
also disables file-based `@plugin`).

Less does not accept an `as` clause on `@use` and does not implement `@from`.
See [Modules and Imports](../features/modules-and-imports.mdx) for the complete
module syntax.

See also: [Plugins](../features/plugins.md) · [Migrating to v5](../usage/migrating-to-v5.md#safer-javascript-execution-model).
