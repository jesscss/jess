---
title: "Command Line Usage"
slug: "/usage/command-line-usage"
audiences:
  - less
origin: less
---
:::info
Compile `.less` files to `.css` from the command line with `lessc`.
:::

If you would rather not use the command line, see [GUIs for Less](../tools/guis-for-less).

## Installing

Less 5 is in alpha. Install it with the `alpha` tag, or npm gives you Less 4:

```bash
npm install --save-dev less@alpha
```

Then run `npx lessc` in your project. To have `lessc` in every folder, install it globally:

```bash
npm install --global less@alpha
```

## Usage

```bash
lessc [option option=parameter ...] <source> [destination]
```

Compile `styles.less` to `styles.css`:

```bash
lessc styles.less styles.css
```

Without a destination, `lessc` prints the CSS. If the source is `-`, it reads the Less from stdin.

## Options specific to `lessc`

_For all other options, see [Less Options](./less-options)._

#### Silent

```bash
lessc --silent styles.less styles.css
lessc --quiet styles.less styles.css
```

`--silent`, or `-s`, prints no errors or warnings. `--quiet` prints no warnings.

#### Version

```bash
lessc -v
lessc --version
```

#### Help

```bash
lessc -h
lessc --help
```

Prints a help message with available options and exits.

#### Makefile

```bash
lessc -M styles.less styles.css
lessc --depends styles.less styles.css
```

Prints a makefile rule for the CSS file, listing every file it is built from. It writes no CSS, and needs the name of the CSS file to print the rule for.

#### No Color

```bash
lessc --no-color styles.less styles.css
```

Prints errors and warnings without colors. The `NO_COLOR` environment variable does the same.

#### Clean CSS

Less 5 has no `--clean-css`. Use [`--compress`](./less-options#compress). The plugin is no longer maintained, and clean-css deletes CSS rules nested in a rule.
