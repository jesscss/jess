---
title: "Imports"
slug: "/features/imports"
audiences:
  - less
origin: less
---
> Import styles from other style sheets

In standard CSS, `@import` at-rules must precede all other types of rules. But Less doesn't care where you put `@import` statements.

Example:

```less
.foo {
  background: #900;
}
@import "./this-is-valid.less";
```

## File Extensions
`@import` statements may be treated differently by Less depending on the file extension:

* If the file has a `.css` extension it will be treated as CSS and the `@import` statement left as-is (see the [inline option](#inline) below).
* If a plugin is installed for its extension, as for `.scss` and `.jess`, that file is imported and read in that plugin's language.
* If it has _any other extension_, such as `.txt` or `.php`, Less looks for the file as you wrote it, then for that name with `.less` added: `theme.txt`, then `theme.txt.less`. Either one is read as Less.
* If it does not have an extension, Less looks for the name with `.less` added.

Examples:

```less
@import "./foo";      // ./foo.less is imported
@import "./foo.less"; // ./foo.less is imported
@import "./foo.php";  // ./foo.php is imported as Less, or ./foo.php.less when there is no ./foo.php
@import "./foo.css";  // statement left in place, as-is
```

When importing a file relative to the current file, prefer `./` for clarity. Less also supports bare specifiers (for example `@import "my-module";`) which often resolve package/module imports, so explicit `./` helps signal local-file intent.

The following options can be used to override this behavior.

## Layers and conditions

After the file name you can write a cascade layer, a feature query and a media query, each optional and in this order, as in CSS:

```less
@import "theme" layer(base) supports(display: grid) screen;
```

If the import is a Less file, its CSS is written inside the matching blocks:

```css
@media screen {
  @supports (display: grid) {
    @layer base {
      /* the CSS of theme.less */
    }
  }
}
```

The conditions apply to the CSS only. You can use the file's variables and mixins anywhere in the importing stylesheet. An import that stays CSS keeps its conditions as you wrote them. To use a variable, interpolate it: `layer(@{name})`.

Browsers read `@import` only at the top of a stylesheet. If a file you import with a condition has a CSS `@import` of its own, such as a web font, move that `@import` to your main file. Less warns when it finds one.

## Import Options
> Less offers several extensions to the CSS `@import` CSS at-rule to provide more flexibility over what you can do with external files.

Syntax: `@import (keyword) "filename";`

The following import options have been implemented:

* `reference`: use a Less file but do not output it
* `inline`: include the source file in the output but do not process it
* `less`: treat the file as a Less file, no matter what the file extension
* `css`: treat the file as a CSS file, no matter what the file extension
* `once`: only include the file once (this is default behavior)
* `multiple`: include the file multiple times
* `optional`: continue compiling when file is not found

> More than one keyword per `@import` is allowed, you will have to use commas to separate the keywords:

Example: `@import (optional, reference) "foo.less";`

### reference
Use `@import (reference)` to import external files, but without adding the imported styles to the compiled output unless referenced.

Released [v1.5.0](https://github.com/less/less.js/blob/master/CHANGELOG.md)

Example: `@import (reference) "./foo.less";`

Imagine that `reference` marks every at-rule and selector with a _reference flag_ in the imported file, imports as normal, but when the CSS is generated, "reference" selectors (as well as any media queries containing only reference selectors) are not output. `reference` styles will not show up in your generated CSS unless the reference styles are used as [mixins](./mixins) or [extended](./extend).

Additionally, **`reference`** produces different results depending on which method was used (mixin or extend):

* **[extend](./extend)**: When a selector is extended, only the new selector is marked as _not referenced_, and it is pulled in at the position of the reference `@import` statement.
* **[mixins](./mixins)**: When a `reference` style is used as an [implicit mixin](./mixins), its rules are mixed-in, marked "not reference", and appear in the referenced place as normal.


#### reference example
This allows you to pull in only specific, targeted styles from a library such as [Bootstrap](https://github.com/twbs/bootstrap) by doing something like this:

```less
.navbar:extend(.navbar all) {}
```

And you will pull in only `.navbar` related styles from Bootstrap.

In Less 5.0, an extend does not reach a rule that a mixin call, a detached ruleset call, a loop or an `if()` writes in the referenced file, such as Bootstrap 3's `.col-md-6`. It adds nothing to the CSS, and Less gives no warning. Import the file without `(reference)` to extend those.


### inline

Use `@import (inline)` to include external files, but not process them.

Released [v1.5.0](https://github.com/less/less.js/blob/master/CHANGELOG.md)

Example: `@import (inline) "not-less-compatible.css";`

You will use this when a CSS file may not be Less compatible; this is because although Less supports most known standards CSS, it does not support comments in some places and does not support all known CSS hacks without modifying the CSS.

So you can use this to include the file in the output so that all CSS will be in one file.


### less

Use `@import (less)` to treat imported files as Less, regardless of file extension.

Released [v1.4.0](https://github.com/less/less.js/blob/master/CHANGELOG.md)

Example:

```less
@import (less) "./foo.css";
```

### css

Use `@import (css)` to treat imported files as regular CSS, regardless of file extension. This means the import statement will be left as it is.

Released [v1.4.0](https://github.com/less/less.js/blob/master/CHANGELOG.md)

Example:

```less
@import (css) "./foo.less";
```
outputs

```less
@import "./foo.less";
```

### once

The default behavior of `@import` statements. It means the file is imported only once where its output would land, and subsequent import statements for that file that would write the same output there will be ignored. Where the output lands is the chain of selectors and at-rule preludes around the import, starting from the root of the stylesheet; a mixin call imports where it is called, a ruleset whose selector is a bare `&` (`& { … }` or `& when (…) { … }`) imports where its parent does, and an imported file's root belongs to the place of the `@import` that brought it in. A copy placed somewhere else does not count, so the file is not hidden where you import it again:

```less
@media print {
  @import "./foo.less"; // foo.less inside @media print
}
@import "./foo.less";   // foo.less again, at the root
```

Two imports whose output would land in the same place give one copy:

```less
.a { @import "./foo.less"; }
.a { @import "./foo.less"; } // ignored: foo.less is already written under .a
```

Less 4 ignored every later import of a file anywhere in the compilation, so the root import above rendered nothing.

An import of a file that is still being imported around it is always ignored, so a file that imports itself, directly or through other files, stops there.

Released [v1.4.0](https://github.com/less/less.js/blob/master/CHANGELOG.md)

This is the default behavior of `@import` statements.

Example:

```less
@import (once) "./foo.less";
@import (once) "./foo.less"; // this statement will be ignored
```


### multiple

Use `@import (multiple)` to allow importing of multiple files with the same name. This is the opposite behavior to once.

Released [v1.4.0](https://github.com/less/less.js/blob/master/CHANGELOG.md)

Example:

```less
// file: foo.less
.a {
  color: green;
}
// file: main.less
@import (multiple) "./foo.less";
@import (multiple) "./foo.less";
```
Outputs

```less
.a {
  color: green;
}
.a {
  color: green;
}
```

A `(multiple)` import of a file that is still being imported around it would add copies without end, so it stops the compile with an `import/cycle` error in the file that writes it. Any other import of such a file is ignored, as above.

### optional

Use `@import (optional)` to allow importing of a file only when it exists. Without the `optional` keyword Less throws a FileError and stops compiling when importing a file that can not be found. 

Released [v2.3.0](https://github.com/less/less.js/blob/master/CHANGELOG.md)

## Remote URLs

In Less 5, an `@import` of an `https://`, `http://` or `//` URL is left in the output as a plain CSS `@import` — nothing is downloaded — unless you opt in to remote imports for specific hosts with the `@jesscss/plugin-remote-import` plugin. See [Remote Imports](../usage/less-options.md#remote-imports) for how to turn it on and the rules it enforces.

```less
// Without the plugin, all three stay as-is in the output.
// With the plugin allowing cdn.example.com:
@import "https://cdn.example.com/theme.less";      // downloaded and imported
@import url("https://fonts.googleapis.com/css?family=Open+Sans"); // stays as-is
@import "https://other.example.com/theme.less";    // error: not on the allow list
```

The allow list says which hosts are downloaded and imported, not which you may link to. With the plugin configured, a URL that Less treats as CSS (a `.css` file, or one marked `(css)`) is never downloaded. A URL without a file extension on a host that isn't allowed — a Google Fonts stylesheet, say — stays a plain CSS `@import`, media query included. Anything else that has to be imported but can't be downloaded — a `.less` URL on another host, or an `(inline)`, `(reference)` or `(less)` import — is an error. Without the plugin, an `(inline)`, `(reference)` or `(less)` import of a URL is an error too, since nothing is downloaded and it can't stay CSS.
