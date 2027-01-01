/// <reference types="vite/client" />

/*
 * What `import … from './theme.less'` gives TypeScript: add
 * `"vite-plugin-jess/client"` to `compilerOptions.types`, which brings
 * `vite/client`. One declaration stands for every stylesheet, so it can't say
 * which variables a stylesheet exposes, or that it exposes any: `set` and `vars`
 * of one that exposes nothing fail in the build, and a name it does not expose
 * throws a `TypeError`.
 */

/* Vite's own declaration has the class map; the CSS Modules come first, as TypeScript takes the first pattern that matches. */
declare module '*.module.less' {
  /** Each custom property that follows from `values`, by its name, as in `{ '--brand': '#08f' }`. */
  export const vars: (values: Readonly<Record<string, string>>) => Record<string, string>;

  /** Sets exposed variables on `target`, the document's root by default. */
  export const set: (values: Readonly<Record<string, string>>, target?: ElementCSSInlineStyle) => void;

  /** `set()` for a page that called `less.modifyVars()`: it also takes a variable's own name, `@gap-size` for `gapSize`, and a number. */
  export const modifyVars: (values: Readonly<Record<string, string | number>>, target?: ElementCSSInlineStyle) => void;
}

declare module '*.module.jess' {
  export * from '*.module.less';
  export { default } from '*.module.less';
}

declare module '*.less' {
  /** The stylesheet's CSS. */
  const css: string;
  export default css;
  export { modifyVars, set, vars } from '*.module.less';
}

declare module '*.jess' {
  export * from '*.less';
  export { default } from '*.less';
}
