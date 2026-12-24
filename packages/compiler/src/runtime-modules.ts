import type { ExportArg, ExportRecipe, ExportTest, TestArg, ExportRuntimeData, PluginInterface } from '@jesscss/core';

/**
 * `runtime` with each function's module as the browser runtime module imports
 * it (ledger A4): a private path a plugin provides (`#less`) becomes its package
 * module (`@jesscss/fns/less`); a package spelling stays as written.
 *
 * ponytail: a relative module is refused, because a `@use` in an imported file
 * resolves against that file, which the recipe does not record; record the
 * resolved file at bind time if a relative function module is ever needed.
 */
export function packageRuntime(runtime: ExportRuntimeData, plugins: readonly PluginInterface[]): ExportRuntimeData {
  return {
    ...runtime,
    derived: Object.fromEntries(Object.entries(runtime.derived).map(([name, recipe]) => [name, packageRecipe(recipe, plugins)])),
    own: Object.fromEntries(Object.entries(runtime.own).map(([name, recipe]) => [name, 'color' in recipe ? recipe : packageRecipe(recipe, plugins)]))
  };
}

function packageRecipe(recipe: ExportRecipe, plugins: readonly PluginInterface[]): ExportRecipe {
  if ('export' in recipe) {
    return recipe;
  }
  const packageArg = (arg: ExportArg): ExportArg => typeof arg === 'string' || 'color' in arg ? arg : packageRecipe(arg, plugins);
  if ('if' in recipe) {
    return { if: recipe.if.map(([test, value]) => [test && packageTest(test, packageArg), packageArg(value)]) };
  }
  if ('join' in recipe) {
    return { ...recipe, join: recipe.join.map(part => typeof part === 'string' ? part : 'unquote' in part ? { unquote: packageRecipe(part.unquote, plugins) } : packageRecipe(part, plugins)) };
  }
  const { module, name } = recipe.fn;
  const provided = plugins.reduce<string | undefined>((found, plugin) => found ?? plugin.packageModule?.(module), undefined);
  if (provided === undefined && (module.startsWith('.') || module.startsWith('/'))) {
    throw new Error(`${name}() reads an exported variable, and the browser runtime cannot import it from the relative module "${module}"; import it from a package.`);
  }
  if (recipe.body !== undefined && (recipe.body.module.startsWith('.') || recipe.body.module.startsWith('/'))) {
    throw new Error(`${name}() names its body in the relative module "${recipe.body.module}", which the browser runtime cannot import; export it from a package.`);
  }
  return {
    ...recipe,
    fn: { module: provided ?? module, name },
    args: recipe.args.map(packageArg)
  };
}

/** `test` with each operand's functions renamed by `arg`. */
function packageTest(test: ExportTest, arg: (arg: ExportArg) => ExportArg): ExportTest {
  const operand = (each: TestArg): TestArg => typeof each !== 'string' && 'text' in each ? each : arg(each);
  switch (test.g) {
    case 'and':
    case 'or': return { ...test, left: packageTest(test.left, arg), right: packageTest(test.right, arg) };
    case 'not': return { ...test, inner: packageTest(test.inner, arg) };
    case 'text': return test;
    case 'cmp':
    case 'match': return { ...test, left: operand(test.left), right: operand(test.right) };
    case 'call': return { ...test, args: test.args.map(operand) };
    default: return { ...test, value: arg(test.value) };
  }
}
