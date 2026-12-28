import { isValueGroupArray, keyword, namedColor, define, checkAny } from '@jesscss/core/value';

/**
 * Sass `meta.type-of($value)` / the global `type-of()`.
 *
 * Verified against `spec/core_functions/meta/type_of.hrx`:
 *   type-of(1) / type-of(1.5px * 3.4em) → number
 *   type-of("c") / type-of(c)           → string   (quoted AND unquoted)
 *   type-of(red)                        → color
 *   type-of(true) / type-of(false)      → bool
 *   type-of(null)                       → null
 *   type-of(()) / type-of(1 2 3)        → list
 *   type-of((a: 1))                     → map
 *
 * `()` stays `list`: Sass reads the empty list as an empty map, but its type is
 * still `list`, and only a `Collection` carries the map type.
 *
 * NOT REPRESENTABLE in the value domain yet, so deliberately unimplemented
 * rather than guessed (each is a missing VALUE KIND, not a missing branch here):
 *   arglist      — no rest-argument value kind
 *   function     — `meta.get-function` does not exist
 *   mixin        — `meta.get-mixin` does not exist
 *   calculation  — no unsimplified-calculation value kind; note that
 *                  `type-of(calc(1px))` is `number` (simplified), only
 *                  `calc(var(--c))` / `clamp(1%, 1px, 2px)` are `calculation`
 */
const typeOf = define('type-of', {
  params: [{ name: 'value', type: 'any', check: checkAny }] as const,
  body: (value) => {
    if (isValueGroupArray(value)) {
      return keyword('list');
    }
    switch (value.type) {
      case 'Dimension': return keyword('number');

      /*
       * A keyword that names a CSS color is a color (`type-of(red)` → `color`,
       * per `spec/core_functions/meta/type_of.hrx`). NamedColor→Keyword
       * convergence keeps `red` a keyword at parse; its colour-ness is consulted
       * here, at the point of use.
       */
      case 'Keyword': return keyword(namedColor(value.value) !== undefined ? 'color' : 'string');
      case 'Arithmetic':
      case 'FunctionCall':
      case 'Quoted':
      case 'Any':
      case 'Url': return keyword('string');
      case 'Color': return keyword('color');
      case 'Bool': return keyword('bool');
      case 'Null': return keyword('null');
      case 'Collection': return keyword('map');
      case 'List':
      case 'Block': return keyword('list');
    }
  }
});

export { typeOf };
export default typeOf;
