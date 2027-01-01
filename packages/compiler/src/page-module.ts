import type { ExportRuntimeData } from '@jesscss/core';
import { pageCode } from './page-code.js';

export interface PageModuleOptions {
  /** Take a colour's name, such as `red`, where the page computes from the colour. */
  readonly colorNames?: boolean;

  /** An expression for whether no other stylesheet of the page shares an exposed variable, where a bundler can answer it. */
  readonly alone?: string;

  /** What to import for one of Jess's packages (`@jesscss/patch-css`), for a tool whose users have not installed them. */
  readonly from?: (name: string) => string;
}

/**
 * The JavaScript module of a stylesheet that exposes variables: its `vars()`,
 * `set()` and `modifyVars()`. It imports `@jesscss/patch-css`, the functions the page runs
 * from `@jesscss/fns`, and an author's own from their files, so a bundler has
 * to build it.
 */
export function pageModule(runtime: ExportRuntimeData, { colorNames = false, alone, from = name => name }: PageModuleOptions = {}): string {
  const lines: string[] = [];
  const jess = (name: string): string => JSON.stringify(from(name));
  const locals = new Map<string, string>();
  const imports = new Map<string, string[]>();
  const local = (module: string, name: string): string => {
    const key = `${module}\n${name}`;
    let id = locals.get(key);
    if (id === undefined) {
      id = `f${locals.size}`;
      locals.set(key, id);
      imports.set(module, [...imports.get(module) ?? [], `${name} as ${id}`]);
    }
    return id;
  };

  const { own, derived, several, spec: rest } = pageCode(runtime, colorNames, local);

  /* The least check the exports need: none when no export has a unit. */
  const byName = new Map(Object.entries(runtime.keys).map(([key, name]) => [name, key]));
  const keyed = (values: Readonly<Record<string, string>>): Record<string, string> => Object.fromEntries(Object.entries(values).map(([name, value]) => [byName.get(name) ?? name, value]));
  const ratios = runtime.ratios.map(name => byName.get(name) ?? name);
  const loose = Object.keys(keyed(runtime.zeros));
  const hold = ratios.length > 0 ? 'holdRatio' : Object.keys(runtime.units).length > 0 ? 'checkUnit' : loose.length > 0 ? 'unitZero' : undefined;
  const spec = {
    keys: runtime.keys,
    ...hold === undefined ? {} : { units: keyed({ ...runtime.zeros, ...runtime.units }) },
    ...hold === undefined || hold === 'unitZero' || loose.length === 0 ? {} : { loose },
    ...ratios.length === 0 ? {} : { ratios }
  };

  /*
   * `vars` and `set` apart, so a page that imports only `vars` drops the writer.
   * `modifyVars` is `set` for a page that called Less 4's `less.modifyVars()`.
   */
  const set = [
    'export const set = (values, target) => writeVars(vars, values, target);',
    'export const modifyVars = (values, target) => set(byVariable(spec, values), target);'
  ].join('\n');
  if (derived.length === 0) {
    const held = hold === undefined ? '' : `, ${hold}`;
    lines.push(
      `import { byVariable, everySheet, exposedVars${held}, writeVars } from ${jess('@jesscss/patch-css')};`,
      `const spec = ${JSON.stringify(spec)};`,
      `const own = (values) => exposedVars(spec, values${held});`,
      'export const vars = (values, target) => everySheet(own, values, target);',
      set
    );
  } else {
    const more = [
      ...hold === undefined ? [] : [`hold: ${local('@jesscss/patch-css', hold)}`, `asHeld: ${local('@jesscss/fns/runtime', 'givenAsHeld')}`],

      /* A value computed from several variables reads the others from the page. */
      ...several ? [`held: ${local('@jesscss/fns/runtime', 'heldOn')}`] : [],
      ...ratios.length === 0 ? [] : [`stands: ${local('@jesscss/fns/runtime', 'percentHeld')}(${JSON.stringify(ratios)})`]
    ].map(each => `, ${each}`).join('');
    lines.push(`import { createVars } from ${jess('@jesscss/fns/runtime')};`, `import { byVariable, share, writeVars } from ${jess('@jesscss/patch-css')};`);
    for (const [module, members] of imports) {
      lines.push(`import { ${members.join(', ')} } from ${module.startsWith('@jesscss/') ? jess(module) : JSON.stringify(module)};`);
    }
    lines.push(
      ...own,
      `const spec = ${JSON.stringify({ defaults: keyed(runtime.defaults), ...spec }).slice(0, -1)}${more}${rest}, derived: { ${derived.join(', ')} } };`,
      `export const vars = ${alone === undefined ? '' : `${alone} ? createVars(spec) : `}share(createVars, spec, ${JSON.stringify(runtime.sheet)});`,
      set
    );
  }
  return lines.join('\n');
}
