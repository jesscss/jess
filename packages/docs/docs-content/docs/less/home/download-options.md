---
title: "Installing & Forking"
slug: "/home/download-options"
audiences:
  - less
origin: less
---
#### [Install the Less 5 alpha in your project](https://www.npmjs.com/package/less)

Less 5 is in alpha. Without `@alpha`, npm installs Less 4:

```bash
npm install --save-dev less@alpha
# or: pnpm add -D less@alpha
```

Then run the compiler from your project toolchain:

```bash
pnpm exec lessc styles.less styles.css
# or: npx lessc styles.less styles.css
```

#### [Clone or fork via GitHub](https://github.com/less/less.js)

Fork the project, test changes locally, and open a pull request when ready.

#### [Download source releases](https://github.com/less/less.js/releases)

Get the latest Less source code by downloading it directly from GitHub.
