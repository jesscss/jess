---
"@jesscss/diagnostics-core": patch
"@jesscss/lint": patch
"@jesscss/language-service": patch
---

Linting a `.less` file now reports the plain CSS mistakes it already reported in a `.css` file: duplicate properties and selectors, shorthands that override what is above them, unknown values, functions, pseudo-classes, elements and media features, deprecated properties, and more. Anything a variable, a mixin or math decides is left alone.

A property's value is checked against the grammar CSS gives that property, so `border: none` and other valid values are no longer reported, and a mistake inside a longer value is: `margin: 1px red` points at `red`.

- A syntax error that stops the parser inside a rule is reported. Such a file used to pass as clean.
- `calc(1px+2px)` in CSS says that `+` needs a space on each side.
- `display: block; display: flex` and other fallback pairs, an empty rule that only extends, `0px` in math or in a variable, and `hsl(120 50 50)` are not reported.
