import { spellsColorName, type ExportArg, type ExportInput, type ExportRecipe, type ExportRuntime } from './export-reads.js';
import { emitValue, isValueGroupArray, type ValueGroup } from './value-eval.js';

/** The runtime's function that makes a list of its items, by separator (`@jesscss/fns/runtime`). */
const LISTS: ReadonlyMap<string, string> = new Map([[' ', 'spaced'], [',', 'commas']]);

/**
 * The recipe of a list one of whose items is an input, which the runtime makes
 * again of its items, or undefined where it holds none, or anything the runtime
 * does not read. Each input it holds is added to `followed`.
 */
export function listRecipe(v: ValueGroup, inputs: ReadonlyMap<object, ExportInput>, followed: Set<object>, runtime: ExportRuntime | undefined): ExportRecipe | undefined {
  const items = isValueGroupArray(v) ? v : v.type === 'List' ? v.value : [];
  const name = LISTS.get(isValueGroupArray(v) ? ' ' : v.type === 'List' ? v.sep : '');
  const held = new Set<object>();
  const args = items.map((item): ExportArg | undefined => {
    const input = inputs.get(item);
    if (input !== undefined) {
      held.add(input.value);
      return input.recipe;
    }
    return listRecipe(item, inputs, held, runtime) ?? (isLiteral(item) ? emitValue(item) : undefined);
  });
  if (name === undefined || held.size === 0 || !args.every(arg => arg !== undefined)) {
    return undefined;
  }
  held.forEach(value => followed.add(value));
  if (runtime !== undefined) {
    runtime.indirect = true;
    runtime.literalNames ||= items.some((item, index) => typeof args[index] === 'string' && spellsColorName(item));
  }
  const fn = { module: '@jesscss/fns/runtime', name };
  return { fn, args, body: { ...fn, any: true } };
}

/** Whether the runtime reads `v` back from its CSS: a literal, or a list of them. */
const isLiteral = (v: ValueGroup): boolean =>
  isValueGroupArray(v)
    ? v.every(isLiteral)
    : v.type === 'List' ? LISTS.has(v.sep) && v.value.every(isLiteral) : v.type === 'Quoted' || ((v.type === 'Dimension' || v.type === 'Color' || v.type === 'Keyword') && !v.bytes.includes('('));
