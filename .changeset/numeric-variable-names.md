---
"@jesscss/less-parser": patch
"@jesscss/parser-shared": patch
"@jesscss/core": patch
"@jesscss/plugin-js": patch
"@jesscss/compiler": patch
"@jesscss/fns": patch
"@jesscss/diagnostics-core": patch
---

Ant Design 3 and 4, NG-ZORRO, View Design and Semantic UI compile again. Three things they use work in `.less` once more, each with a warning that it is deprecated and will be removed in a future version:

- inline JavaScript in backticks, with `javascriptEnabled: true` and `@jesscss/plugin-js` installed. It runs with no access to files, environment variables, the network or other modules.
- variable names that start with a digit (`@14px: 1rem;`).
- a combinator at the end of a selector (`table > { thead { … } }`).

None of them has a `.jess` form.

Also fixed:

- A file that imports another and overrides its variable keeps the override: `@import "base"; @c: black;` could give the value from `base`.
- In nested output, the rules inside `&-name { … }` stay nested, so they weigh what the same rules weigh beside them, and a rule using `&` under `::before` or `::after` is written flat, since browsers drop it when nested.
- `[class^=~"…"]` parses, an interpolated attribute works inside `:not()` and `:is()`, and `color()` reads escaped text.
- With nesting turned off, what is written before `&` stays first: `.select { .box { .disabled& {} } }` prints `.disabled:is(.select .box)`, not `.select .box.disabled`. Both match the same elements.
