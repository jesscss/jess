---
title: "Programmatic Usage"
slug: "/usage/programmatic-usage"
audiences:
  - less
origin: less
---
The main entry point into `less` is the `less.render` function. This takes the following format

```js
less.render(lessInput, options)
    .then(function(output) {
        // output.css = string of css
        // output.map = string of sourcemap
        // output.imports = array of string filenames of the imports referenced
        // output.js = string of the script for `@expose`d variables, with `js: true`
    },
    function(error) {
    });

// or...

less.render(css, options, function(error, output) {})
```

The options argument is optional. With a callback, `less.render()` calls it when the CSS is ready. Without one, it returns a promise. Both finish after `less.render()` returns. In Less 4 a callback could run before that, so move any code that relied on it into the callback. Less 5 has no `syncImport` option.

If you wanted to render a file, you would first read it into a string (to pass to less.render) and then set the filename field on options to be the filename of the main file. less will handle all the processing of the imports.

The `sourceMap` option is an object which enables you to set sub sourcemap options. Available sub options are: `sourceMapURL`,`sourceMapBasepath`,`sourceMapRootpath`,`outputSourceFiles` and `sourceMapFileInline`. Notice that the `sourceMap` option is not available for the less.js in browser compiler now.

```js
less.render(lessInput)
    .then(function(output) {
        // output.css = string of css
        // output.map = undefined
    });

less.render(lessInput, {sourceMap: {}})
    .then(function(output) {
        // output.css = string of css
        // output.map = string of sourcemap
    });

less.render(lessInput, {sourceMap: {sourceMapFileInline: true}})
    .then(function(output) {
        // output.css = string of css \n /*# sourceMappingURL=data:application/json;base64,eyJ2ZXJ..= */
        // output.map = string of sourcemap
    });
```

### Getting Access to the Log

You can add a log listener with the following code

```js
less.logger.addListener({
    debug: function(msg) {
    },
    info: function(msg) {
    },
    warn: function(msg) {
    },
    error: function(msg) {
    }
});
```

Note: all functions are optional. `warn` gets each warning about the stylesheet, such as a deprecated feature, with its file and line. They are also in `output.warnings`. After five of one kind, the rest are counted in one line; the option `verbose: true` gives every one. `warn` also tells you about a deprecated option. An error is not logged: it is passed to the callback, or rejects the promise.
