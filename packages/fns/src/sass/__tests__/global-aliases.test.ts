import { describe, expect, it } from 'vitest';
import { collection, dimension, keyword, list, serializeValue, type ValueGroup } from '@jesscss/core';
import type { MaybePromise } from '@jesscss/awaitable-pipe';
import { sync, call } from '../../__tests__/harness.js';
import * as sassGlobals from '../index.js';
import { sassFns } from '../registry.js';
import * as listModule from '../list/index.js';
import * as mapModule from '../map/index.js';

/**
 * The deprecated Sass GLOBALS whose name differs from the module member name.
 *
 * A registry keys on `fn.name`, so a global spelling needs its own callable —
 * exporting the module member from the global index registers the MODULE name
 * and leaves the global unreachable. These assertions pin both halves: the
 * global name is registered, the module member name is NOT registered as a
 * global, and the delegator produces exactly what the module body produces.
 *
 * Global name list: `spec/core_functions/{map,list}` in sass-spec, mirrored in
 * `sass/FUNCTION_CATALOG.md`. `map.set` and the `map.deep-*` members are absent
 * on purpose — dart-sass never gave them a global spelling.
 */

const globalNames = sassFns.map(fn => fn.name);

const nested = collection([{ key: keyword('c'), value: dimension(3) }]);
const map = collection([
  { key: keyword('a'), value: dimension(1) },
  { key: keyword('b'), value: nested }
]);
const commaList = list([dimension(1), dimension(2)]);

const bytes = (value: MaybePromise<ValueGroup>): string => serializeValue(sync(value));

describe('sass globals — renamed map members', () => {
  it('registers the `map-` prefixed global names', () => {
    for (const name of ['map-get', 'map-has-key', 'map-keys', 'map-values', 'map-merge', 'map-remove']) {
      expect(globalNames).toContain(name);
    }
  });

  it('does not register a module member name as a bare global', () => {
    for (const name of ['get', 'has-key', 'keys', 'values', 'merge', 'remove', 'set']) {
      expect(globalNames).not.toContain(name);
    }
  });

  it('delegates to the module body, including the rest parameter', () => {
    expect(bytes(call(sassGlobals.mapGet, map, keyword('a')))).toBe(bytes(call(mapModule.get, map, keyword('a'))));
    expect(bytes(call(sassGlobals.mapGet, map, keyword('b'), keyword('c')))).toBe('3');
    expect(bytes(call(sassGlobals.mapHasKey, map, keyword('b'), keyword('c')))).toBe('true');
    expect(bytes(call(sassGlobals.mapKeys, map))).toBe(bytes(call(mapModule.keys, map)));
    expect(bytes(call(sassGlobals.mapValues, map))).toBe(bytes(call(mapModule.values, map)));
    expect(bytes(call(sassGlobals.mapRemove, map, keyword('a'), keyword('b')))).toBe(bytes(call(mapModule.remove, map, keyword('a'), keyword('b'))));
    expect(bytes(call(sassGlobals.mapMerge, map, nested))).toBe(bytes(call(mapModule.merge, map, nested)));
  });
});

describe('sass globals — renamed list member', () => {
  it('registers `list-separator`, not the bare module name `separator`', () => {
    expect(globalNames).toContain('list-separator');
    expect(globalNames).not.toContain('separator');
  });

  it('keeps the eight list members whose global name is unchanged', () => {
    for (const name of ['length', 'nth', 'index', 'is-bracketed', 'set-nth', 'join', 'append', 'zip']) {
      expect(globalNames).toContain(name);
    }
  });

  it('delegates to the module body', () => {
    expect(bytes(call(sassGlobals.listSeparator, commaList))).toBe(bytes(call(listModule.separator, commaList)));
    expect(bytes(call(sassGlobals.listSeparator, commaList))).toBe('comma');
  });
});
