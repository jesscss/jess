/*
 * What `import … from './theme.less'` gives TypeScript: add
 * `"rollup-plugin-jess/client"` to `compilerOptions.types`. One declaration
 * stands for every stylesheet, so it can't say which variables a stylesheet
 * exposes, or that it exposes any: `set` and `vars` of one that exposes nothing
 * fail in the build, and a name it does not expose throws a `TypeError`.
 */
declare module '*.less' {
  /** The stylesheet's CSS. */
  const css: string;
  export default css;

  /** Each custom property that follows from `values`, by its name, as in `{ '--brand': '#08f' }`. */
  export const vars: (values: Readonly<Record<string, string>>) => Record<string, string>;

  /** Sets exposed variables on `target`, the document's root by default. */
  export const set: (values: Readonly<Record<string, string>>, target?: ElementCSSInlineStyle) => void;

  /** `set()` for a page that called `less.modifyVars()`: it also takes a variable's own name, `@gap-size` for `gapSize`, and a number. */
  export const modifyVars: (values: Readonly<Record<string, string | number>>, target?: ElementCSSInlineStyle) => void;
}

declare module '*.jess' {
  export * from '*.less';
  export { default } from '*.less';
}
