import { isThenable, type MaybePromise } from '@jesscss/awaitable-pipe';
import type { ValueGroup } from '@jesscss/core';
import { callBuiltIn, toNativeLessValue } from './values.js';

/*
 * One call of a Less 4 plugin function, however the plugin was loaded: by
 * `@plugin` (`@jesscss/plugin-js`, in the script sandbox) or passed to the
 * compiler as an object (`less-api-bridge.ts`).
 */

/** One `less.logger` record. */
export type LessLogRecord = { level: 'warn' | 'error' | 'info' | 'debug'; message: string };

/**
 * `less.logger` is captured by a plugin at LOAD time but must reach the host
 * diagnostics of whichever CALL is in flight, so it writes to the records of
 * the call that is running.
 */
let activeLogs: LessLogRecord[] | null = null;

const recorded = (level: LessLogRecord['level']) => (message: unknown): void => {
  activeLogs?.push({ level, message: String(message) });
};

export const lessLogger = {
  warn: recorded('warn'),
  error: recorded('error'),
  info: recorded('info'),
  debug: recorded('debug')
};

/** What the live call site answers a plugin function. */
export interface LessCallFacts {
  variable(name: string): { value: unknown; important?: boolean } | null;
  call(name: string, args: ValueGroup[]): unknown;
  readonly fileInfo: { readonly filename: string; readonly entryPath: string } | null;
}

/** What a plugin function did: its return value as it is, what it logged, and whether it set `!important`. */
export interface LessCallOutcome {
  readonly raw: unknown;
  readonly logs: readonly LessLogRecord[];
  readonly important: boolean;
}

/*
 * The host learns a plugin's function names when the plugin loads, so a
 * function or plugin added from inside a function body would never be callable.
 */
const refuseRegistrationInBody = (): never => {
  throw new Error('Less @plugin: functions and plugins can only be added while the plugin loads, not from inside a function body.');
};

/** A variable the live call site resolved, as a plugin body reads it from `frame.variable()`. */
const liveVariable = (entry: { value: unknown; important?: boolean } | null) => (entry === null
  ? null
  : { value: toNativeLessValue(entry.value), important: entry.important ? '!important' : '' });

const liveCall = (fnName: string, answer: unknown): unknown => {
  if (answer === null || answer === undefined) {
    throw new Error(`Less @plugin: built-in function "${fnName}" could not be evaluated with these arguments.`);
  }
  return toNativeLessValue(answer);
};

/** The manager a plugin was installed with: its members, and the `less` it was handed. */
type InstalledManager = { readonly less: object };

/**
 * A plugin manager's per-call part: the function registry its `less` serves
 * built-ins from, and that `less`, built on first read (it copies the whole
 * object, and most plugin bodies use the `less` they were installed with).
 */
const callParts = new WeakMap<object, { readonly functionRegistry: object; less: object | undefined }>();

const callManagers = new WeakMap<InstalledManager, object>();

/**
 * The prototype of every call's `pluginManager`: the manager the plugin was
 * installed with, refusing registration from a body, its `less` reading the
 * call's own registry. Built once per plugin, since `Object.create` with
 * property descriptors is the costly part of a call's `this`.
 */
function callManagerFor(installed: InstalledManager): object {
  const known = callManagers.get(installed);
  if (known !== undefined) {
    return known;
  }
  const manager: object = Object.create(installed, {
    less: {
      get(this: object): object | undefined {
        const call = callParts.get(this);
        return call && (call.less ??= Object.defineProperties({}, {
          ...Object.getOwnPropertyDescriptors(installed.less),
          functions: { value: { functionRegistry: call.functionRegistry }, enumerable: true }
        }));
      }
    },
    addPlugin: { value: refuseRegistrationInBody },
    addPlugins: { value: refuseRegistrationInBody }
  });
  callManagers.set(installed, manager);
  return manager;
}

/**
 * The `this` a Less 4 plugin function body expects: `this.context` with
 * `frames` / `importantScope` / `pluginManager`, plus `this.currentFileInfo`.
 * Each call gets its own, answered by its own call site.
 */
function createCallContext(installed: InstalledManager, facts: LessCallFacts) {
  const frame = {
    variable: (name: unknown) => liveVariable(facts.variable(String(name))),
    property: () => null,
    functionRegistry: null
  };
  const functionRegistry = {
    get(name: unknown) {
      const fnName = String(name);
      return (...callArgs: unknown[]) => liveCall(fnName, callBuiltIn(fnName, callArgs, (called, args) => facts.call(called, args)));
    },
    add: refuseRegistrationInBody,
    addMultiple: refuseRegistrationInBody
  };
  const pluginManager: object = Object.create(callManagerFor(installed));
  callParts.set(pluginManager, { functionRegistry, less: undefined });
  const importantScope: Array<{ important?: unknown } | undefined> = [{ important: '' }];
  return {
    context: {
      frames: [frame],
      importantScope,
      pluginManager,
      compress: false,
      numPrecision: 8
    },
    currentFileInfo: facts.fileInfo ?? { filename: '', entryPath: '' },
    index: 0,
    importantScope,
    pluginManager
  };
}

/** Call a plugin's function with the compiler's `args`, as `installed`'s plugin, from the call site that answers `facts`. */
export function callLessFunction(
  installed: InstalledManager,
  fn: (...args: unknown[]) => unknown,
  args: readonly unknown[],
  facts: LessCallFacts
): MaybePromise<LessCallOutcome> {
  const context = createCallContext(installed, facts);
  const logs: LessLogRecord[] = [];
  const outer = activeLogs;
  const finish = (raw: unknown): LessCallOutcome => ({
    raw,
    logs,
    important: context.importantScope.some(entry => Boolean(entry?.important))
  });
  let raw: unknown;
  activeLogs = logs;
  try {
    raw = fn.apply(context, args.map(toNativeLessValue));
  } finally {
    /* A promise's function is still running, so what it logs is still this call's. */
    if (!isThenable(raw)) {
      activeLogs = outer;
    }
  }
  if (!isThenable(raw)) {
    return finish(raw);
  }
  return Promise.resolve(raw).then(finish).finally(() => {
    if (activeLogs === logs) {
      activeLogs = null;
    }
  });
}
