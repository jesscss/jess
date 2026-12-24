import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Context } from '@jesscss/core';
import { defineFunction, emitValue, HEX, makeColorHsl, makeDimension, makeKeyword, sniffLiteral, type PluginCallCtx, type Value } from '@jesscss/core';
import { LessApiBridge } from '../src/less-api-bridge.js';
import { LessCompatPlugin } from '../src/plugin.js';
import { toNativeLessValue } from '../src/values.js';

const fnCtx: PluginCallCtx = {
  modes: { unitMode: 'preserve' },
  stringify: emitValue,
  lookupVariable: () => null,
  callFunction: () => undefined,
  currentFileInfo: { filename: '', entryPath: '' },
  log: () => undefined,
  markImportant: () => undefined
};

function hasNativeValue(value: unknown): value is { readonly value: readonly unknown[] } {
  return typeof value === 'object' && value !== null && 'value' in value && Array.isArray(value.value);
}

describe('AST-v2 native function boundary', () => {
  it('contributes typed Fn values directly to the Context plugin host', () => {
    const double = defineFunction('double', {
      variadic: true,
      params: [],
      body: () => makeDimension(2)
    });
    const context = new Context({}, []);
    new LessCompatPlugin({ functions: [double] }).setContext(context);
    expect(context.pluginHost?.globalFns).toEqual([double]);
  });

  it('does not install a second executable @plugin loader', () => {
    const loader = () => [];
    const context = new Context({}, []);
    context.pluginHost = { loadPlugin: loader };

    new LessCompatPlugin().setContext(context);

    expect(context.pluginHost?.loadPlugin).toBe(loader);
  });

  it('does not add executable @plugin loading to an empty Context', () => {
    const context = new Context({}, []);

    new LessCompatPlugin().setContext(context);

    expect(context.pluginHost?.loadPlugin).toBeUndefined();
  });

  it('keeps the compat plugin entrypoint free of the archived visitor adapter', () => {
    const source = readFileSync(fileURLToPath(new URL('../src/plugin.ts', import.meta.url)), 'utf8');
    expect(source).not.toMatch(/from '\.\/transform|LessAdapterBase|JsFunction/);
    expect(source).not.toContain('toLessNode(');
    expect(source).not.toContain('fromLessPluginReturnValue(');
  });

  it('adapts Less plugin installs through the shared bridge', async () => {
    const bridge = new LessApiBridge([{
      install(less, _manager, functions) {
        functions.add('increment', value => new less.tree.Dimension(Number(value?.valueOf?.() ?? value) + 1));
      }
    }]);
    expect(bridge.globalFns).toHaveLength(1);
    const result = await bridge.invokeRawFunction(bridge.globalFns[0]!, [makeDimension(4)], fnCtx);
    expect(result).toEqual(makeDimension(5));
  });

  it('does not materialize unused child value wrappers for raw sequence args', async () => {
    let bytesReads = 0;
    const child: Value = {
      type: 'Keyword',
      text: 'child',
      get bytes() {
        bytesReads++;
        return 'child';
      }
    };
    const bridge = new LessApiBridge();
    const fn = bridge.addFunction('probe', () => {
      expect(bytesReads).toBe(0);
      return 'ok';
    });
    const result = await bridge.invokeRawFunction(fn, [[child]], fnCtx);
    expect(emitValue(result!)).toBe('ok');
    expect(bytesReads).toBe(0);
  });

  it('caches lazy child wrappers when a Less plugin reads a sequence arg repeatedly', async () => {
    const child: Value = { type: 'Keyword', text: 'child', bytes: 'child' };
    const bridge = new LessApiBridge();
    const fn = bridge.addFunction('probe', (arg) => {
      expect(hasNativeValue(arg)).toBe(true);
      if (!hasNativeValue(arg)) {
        return 'bad';
      }
      const first = arg.value;
      const second = arg.value;
      expect(first).toBe(second);
      expect(first[0]).toBe(second[0]);
      return 'ok';
    });
    const result = await bridge.invokeRawFunction(fn, [[child]], fnCtx);
    expect(emitValue(result!)).toBe('ok');
  });

  it('hands a plugin the real channels of a computed or named colour', () => {
    const rgbOf = (value: unknown): unknown =>
      typeof value === 'object' && value !== null && 'rgb' in value ? value.rgb : undefined;
    expect(rgbOf(toNativeLessValue(makeColorHsl([45, 1, 0.5], 1, HEX)))).toEqual([255, 191.25, 0]);
    expect(rgbOf(toNativeLessValue(makeKeyword('white')))).toEqual([255, 255, 255]);
  });

  it('gives a colour argument its CSS text as `value`', async () => {
    const bridge = new LessApiBridge([{
      install(_less, _manager, functions) {
        functions.add('upper', color => String(typeof color === 'object' && color !== null && 'value' in color ? color.value : color).toUpperCase());
      }
    }]);
    const upper = async (arg: Value) => emitValue((await bridge.invokeRawFunction(bridge.globalFns[0]!, [arg], fnCtx))!);
    expect(await upper(makeKeyword('red'))).toBe('RED');
    expect(await upper(sniffLiteral('#fff'))).toBe('#FFF');
  });

  it('hands a plugin a plain identifier as a tree.Keyword', () => {
    const { tree } = new LessApiBridge().less;
    const bold = toNativeLessValue(makeKeyword('bold'));
    expect(bold).toBeInstanceOf(tree.Keyword);
    expect(bold).toMatchObject({ type: 'Keyword', value: 'bold' });
  });
});
