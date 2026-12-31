---
title: "Browser Support"
slug: "/usage/browser-support"
audiences:
  - less
origin: less
---
Less 5 compiles at build time, so which browsers you can support depends on the CSS it writes, not on Less.

- **Nesting.** Less 5 writes native CSS nesting by default. For older browsers, set `collapseNesting` to `'native'` or `'compact'` to flatten it, or to `'concat'` to join selectors as Less 4 did, which also needs no `:is()` support. See [Migrating to v5](./migrating-to-v5).
- **Exposed variables.** A color calculated from an [exposed variable](./using-less-in-the-browser) is written with [relative color syntax](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_colors/Relative_colors), which needs a recent browser.
