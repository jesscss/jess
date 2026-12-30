// @ts-nocheck
/*
 * Less 4's inline JavaScript (`` `…` ``), run where it can reach nothing: a
 * thread with no permission at all, not even to read the project's own files,
 * which the engine must have and a `.env` can be among (owner 2026-12-30:
 * "shown to compile in isolation and not pull sensitive local info").
 *
 * The main thread starts it (`startIsolate`): Deno delays the messages of a
 * thread that another worker started by about half a second. It shares a buffer
 * with the engine, so a call is synchronous, as a value's evaluation is.
 *
 * The buffer is a state word, a length word, and the JSON of a request or its
 * reply. One thread serves the process: a library defines its functions as
 * globals in one expression and calls them in the next (Ant Design's `colorPalette`).
 */
const IDLE = 0;
const REQUEST = 1;
const REPLY = 2;
const HEADER = 8;
const SIZE = 1 << 24;

/** The isolated thread's whole program. It must not refer to anything outside itself. */
const isolate = () => {
  const { load, wait, store, notify } = Atomics;
  const { parse, stringify } = JSON;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const Script = Function;
  const { postMessage } = self;

  /* No permission is behind any of these; without them the code cannot learn a path or end the thread either. */
  for (const name of ['Deno', 'process', 'close', 'Worker', 'postMessage', 'location']) {
    delete globalThis[name];
  }

  /* What the code prints goes to stderr: the engine answers the compiler over stdout. */
  const { error } = console;
  for (const name of Object.keys(console)) {
    if (typeof console[name] === 'function') {
      console[name] = error;
    }
  }
  const run = ({ code, variables }) => {
    const self = Object.fromEntries(Object.entries(variables).map(([name, css]) => [name, { value: css, toJS: () => css }]));
    const result = new Script(`return (${code}\n)`).call(self);
    if (typeof result === 'number' && Number.isFinite(result)) {
      return { number: result };
    }
    return typeof result === 'string' ? { string: result } : { text: Array.isArray(result) ? result.join(', ') : String(result) };
  };

  /* Nothing the code throws or returns may escape: the engine waits for a reply. */
  const answer = (bytes, length) => {
    let encoded;
    try {
      encoded = encoder.encode(stringify(run(parse(decoder.decode(bytes.slice(0, length))))));
    } catch (error) {
      let reason = 'it threw a value that has no text.';
      try {
        reason = (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 1000);
      } catch {}
      encoded = encoder.encode(stringify({ error: reason }));
    }
    return encoded.length > bytes.length ? encoder.encode(stringify({ error: 'the result is too long.' })) : encoded;
  };
  self.onmessage = ({ data }) => {
    const state = new Int32Array(data, 0, 2);
    const bytes = new Uint8Array(data, 8);
    postMessage('ready');
    for (;;) {
      for (let now = load(state, 0); now !== 1; now = load(state, 0)) {
        wait(state, 0, now);
      }
      const encoded = answer(bytes, state[1]);
      bytes.set(encoded);
      state[1] = encoded.length;
      store(state, 0, 2);
      notify(state, 0);
    }
  };
};

/** On the main thread: start the isolated thread and give the engine's worker the buffer both share. */
export const startIsolate = (engine) => {
  const buffer = new SharedArrayBuffer(SIZE + HEADER);
  const thread = new Worker(`data:text/javascript,${encodeURIComponent(`(${isolate})()`)}`, { type: 'module', deno: { permissions: 'none' } });
  thread.onmessage = () => engine.postMessage({ isolate: buffer });
  thread.postMessage(buffer);
};

let connected;
let connect;

/** In the engine: the buffer the main thread answered with. */
export const isolateStarted = buffer => connect(buffer);

/** In the engine: what runs one expression, once the isolated thread is there. */
export const inlineJavaScript = () => connected ??= new Promise((resolve) => {
  connect = resolve;
  self.postMessage({ isolate: true });
}).then((buffer) => {
  const state = new Int32Array(buffer, 0, 2);
  const bytes = new Uint8Array(buffer, HEADER);
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  return (code, variables) => {
    const request = encoder.encode(JSON.stringify({ code, variables }));
    if (request.length > bytes.length) {
      return { error: 'the code is too long.' };
    }
    bytes.set(request);
    state[1] = request.length;
    Atomics.store(state, 0, REQUEST);
    Atomics.notify(state, 0);

    /* A loop that never ends holds this thread too, and the host ends the process when the render overruns its time. */
    while (Atomics.load(state, 0) !== REPLY) {
      Atomics.wait(state, 0, REQUEST);
    }
    const reply = JSON.parse(decoder.decode(bytes.slice(0, state[1])));
    Atomics.store(state, 0, IDLE);
    return reply;
  };
});
