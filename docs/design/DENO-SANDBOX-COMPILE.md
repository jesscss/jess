# Sandboxed compiles run whole in Deno

**Status:** decided (§8; ledger row A19) and implemented. A render that
reaches a sandboxed script moves whole into the Deno engine (`routeRender`,
`packages/compiler/src/sandbox-route.ts`). The move is triggered by the script
plugin's `import` and `importLessPlugin`, or earlier, for a placed `@plugin`, by
`rerouteForPlacedPlugins` (`packages/core/src/plugin-reroute.ts`). The engine
runs under native `--allow-read`/`--allow-net` flags
(`packages/jess-plugin-js/src/engine.ts`). §1 describes the per-call worker
this replaced. Tracks jesscss/jess#497. It replaces
the per-call worker and the permission broker described in
[`architecture/js-execution-deno-spec.md`](../architecture/js-execution-deno-spec.md)
(its "Permission broker" section and its non-goal "running the entire Jess
compile in Deno"), and its value bridge: a plugin call converts values once
each way, with no wire format (§3). The rest of that spec (lazy activation,
script boundaries, error categories) still holds.

Section 8 records the trust and API decisions this design rests on.

## 1. What it replaced

`@jesscss/plugin-js` ran stylesheet JavaScript (Less `@plugin`, script `@use`)
in a Deno subprocess. The compile stayed in Node, so every plugin function call
during evaluation was a round trip: encode, pipe, wait, decode. Every file
access Deno made was a second round trip, to a permission broker socket in the
Node host.

Measured then on `dev` (`66717170b`, Node 24.11.1, Deno 2.9.6, M4 Pro at load
averages 10–20, so indicative), compiling the less.js corpus
`3rd-party/bootstrap4.less`:

| Per render | Value |
|---|---|
| `@plugin` scripts loaded | 8, on every render |
| plugin function calls, one round trip each | 2,437 |
| main thread idle, waiting on the worker | 115 ms of a 388 ms warm render (medians of 10) |
| render time when the first `@plugin` is reached | 145 ms into the first render (735 ms total); 51–64 ms into a warm render (325–540 ms) |

Now a plugin call is a function call inside the engine (§3), and a warm
`bootstrap4.less` render in the engine costs what the same render costs in
Node with scripts unsandboxed: 109–111 ms against 107–111 ms (5 interleaved
rounds, medians of 25 warm renders, M4 Pro at load average ~5, so
indicative).

## 2. The routing rule

A compile runs in one of two places, and the CSS must not depend on which.

- **In Node, as today.** This is every compile that does not execute
  stylesheet JavaScript, including compiles where `@jesscss/plugin-js` is
  installed but never reached. Such a compile pays nothing new.
- **Whole in Deno.** A compile that reaches a script boundary served by
  `@jesscss/plugin-js` (the boundaries of the spec's "Lazy Activation
  Contract": a `@plugin` or script `@use` that resolves to a `.js`/`.ts`
  module, other than Jess's own `@jesscss/fns` modules, which run in-process
  unsandboxed, §8.1) runs whole inside the
  Deno sandbox: parse, evaluate and serialize. Plugin calls are ordinary
  in-process function calls there.

The rule needs no prediction. A compile starts in Node. The first time it
reaches a script boundary, the plugin-js proxy stops it, and the compiler runs
that render again in Deno. The compiler remembers that entry path, so later
renders of it go to Deno directly. The CLI uses the same compiler, so it
behaves the same way and switches to Deno only when the compile needs it.

A `@plugin` evaluation is certain to reach moves the render earlier, when
import planning places its document, and the rest of the import graph is
never parsed in Node only to be thrown away. That is a `@plugin` at the top
level of the entry, or of a sheet reached through plain imports on the
document's top-level chain (no at-rule, `(reference)` import or `@compose`
above it), whose target is a plain string, and whose loader runs every
script in the sandbox (`PluginInterface.sandboxesScripts`, as plugin-js
does): `rerouteForPlacedPlugins` (core) checks each sheet the planner places.
It loads nothing; a `@plugin` that does not load, or a compile with scripts
disabled, is left to evaluation, which reports it. A `@plugin` that is only
conditionally evaluated (inside a mixin, a guarded rule, an at-rule or a
detached ruleset, or in a sheet imported there) moves the render only if
evaluation reaches it, as before: moving early must never change where a
compile that does not reach a script runs. A sheet whose earlier statement
fails (`@import "./missing.less"; @plugin "./p.js";`) still moves when its
`@plugin` is placed, and the engine then reports the same error: one extra
engine start, with identical output.

The stop must not be swallowed. The `@plugin` load path reports load failures
as diagnostics and keeps evaluating (P45), so the proxy signals the reroute
through a value the compiler checks, not through a load error.

**Started ahead of time.** The first render in a process starts its
compiler's engine at once: Deno spawns, imports the compiler and loads the
entry's dialect while the render runs in Node, so a render that reaches a
script finds it warm. A render that loads no script lets it go (the process
is killed and the code-closure walk still in flight is aborted), and no later
render in that process starts one ahead of time. Its output never depends on
Deno. Its cold start pays, on the main thread, the plugin import, the spawn
call and the early read-root discovery: the read roots (§8.2) are found with
synchronous file reads, which cannot be aborted, and cost one `realpath` per
link in the governing `node_modules` (about 2 ms warm for this workspace's 76
links, 44 ms with a cold file cache). Deno spawns on the read set its code
closure can only add to (the read roots and the compiler's and plugin-js's own
packages) while the closure, about a hundred package manifests, is walked with
asynchronous reads that the let-go aborts; when the closure adds a folder, the
process is switched before any render reaches it. An entry outside the
compiler's install (a global or npx CLI, whose packages are in no read root) is
the exception: there the closure always adds folders, so it is walked first,
with synchronous reads (15–22 ms on the main thread). The walk still awaits each
step, but every await settles in a microtask, so it ends before any timer or
I/O callback in the process runs, unless an asynchronous walk of the same files
is already in flight (another render's), which it then joins. Deno then starts
once on the full read set instead of being started, killed and started again.

**Compilers that can run there.** A compiler class runs in the engine when it
declares its own `static moduleIdentity` (module and export), as jess's
`Compiler` and `DefaultCompiler` do. A script reached by any other compiler,
or outside a render (`compile`, a direct plugin call), is refused with an
error that says so; there is no per-call path any more.

**Where the script plugin comes from.** `@jesscss/plugin-js` is the sandbox,
so the compiler resolves it from where the compiler is installed
(`scriptPluginResolveFrom`), never from the stylesheet's folder. A
`node_modules` beside the entry belongs to the code being compiled, whose
scripts run sandboxed; a `@jesscss/plugin-js` shipped there would otherwise be
imported into the host process. A global `jess` therefore needs
`@jesscss/plugin-js` installed beside it, not only in the project.

## 3. How a compile enters Deno

- **One process per compiler.** A `Compiler` owns one Deno process per read
  set (§5), started on its first sandboxed render and kept warm between renders. It is
  killed on dispose, after an idle timeout, or when a render overruns its time
  limit, as the worker is today.
- **One message per render.** The host sends one `render` request. It carries
  the entry path (or the source text, for `renderString`), the compiler
  options and render options as data, and the host facts the compile reads
  from its process (cwd, terminal width, colour support). The reply carries
  the CSS, the source map when one was requested, and the diagnostics the
  compile collected. The host prints those diagnostics, so a sandboxed compile
  reports exactly what an in-process one does. A thrown `JessError` is rebuilt
  as a `JessError`.
- **What runs inside.** The Deno side imports the same compiler package the
  host uses, from where it is installed, and renders with the script runtime
  in-process. A call of a `@use`d function is a function call over the
  compiler's own nodes (ledger A23). So is a `@plugin` function's, but there the
  compiler's values become the Less 4 tree nodes a plugin reads, and its result becomes a compiler
  value, each converted once (`toNativeLessValue` / `fromNativeLessValue`
  in `@jesscss/plugin-less-compat`), with no wire format in between.
- **Plugins load once.** A script loads once per Deno process and loads again
  only when its file changes.
- **One trust domain per compiler.** Scripts share the engine's realm with the
  compiler and with each other, so a script in one render can change what
  later renders in that engine produce. That is by design (ledger A19 (5)).
  Owner 2026-11-01, verbatim: *"the point of sandboxing is not to isolate
  compiles from each other, and its not to do "perfect" sandboxing... its to
  prevent someone being surprised that a stylesheet can read / execute JS,
  and make sure that doesnt' mean it's pulling private documents / caches
  from their computer"* and *"it's more like "reasonable isolation" is what
  we're building, not like CIA-grade sandboxing"*; and the same day the
  owner chose, verbatim, *"One trust domain per Compiler"*. What the sandbox
  guards is the machine: the user's files outside the read root, their
  caches, and the network.
- **Entry points.** `render`, `renderToResult` and `renderString` route as
  above. `compile` (internal: parse plus static imports) evaluates nothing, so
  it reaches no script boundary and stays in Node.

## 4. How host plugins and functions cross

Nothing crosses as a live object.

- **A plugin instance** crosses as its module identity: the module that
  exports its factory or class, the export name, and the arguments it was
  created with. Deno imports that module and creates the plugin again.
- **A function** in the options (an inline Less plugin's `install`, a
  function-valued option) crosses as its source, `fn.toString()`, and is
  rebuilt in Deno. Plugin functions are pure, so the source is the whole
  function. A rebuilt function that reads a variable from the caller's scope
  fails with an error that names the variable and the option path, instead of
  resolving it to a global or `undefined`. Functions are rebuilt only inside
  Deno.
- **Config settings cross as data.** Owner 2026-11-01: "Host sends config as
  data". A file's settings are every `styles.config.*` from its folder up to
  its package root, merged (C19), and the sandbox cannot read a config above
  its read root. So the host sends the settings it resolved for the entry's
  folder with the render, and the engine uses them for every file in that
  folder; it never reads a config file for them.
- **The configs above the read root cross as data too.** Every config above a
  read root is an ancestor of every folder inside it, so the host runs that
  part of the search once per render, from the folder just above each read
  root (in each spelling the render uses), and sends what it merges to. For a
  file in another folder (an import only the render finds), the engine loads
  the configs it may read itself and, when its search leaves the readable
  folders before a package root, merges them over that chain: the settings
  the file has in Node, with no read root widened. The engine decodes such a
  chain only when a file first needs it (`prepareConfigsFor`, awaited by
  `Context.getTree` before the file is parsed through `prepareSource`):
  decoding loads and runs a recorded plugin factory, so a chain no file needs
  is never loaded and cannot fail the render.
- **What still fails loudly.** Settings a file needs that cannot cross into
  the sandbox (a config holding an object that records no factory, such as a
  class-based plugin made without `recordPluginModule`), or that cannot be
  loaded there (a recorded factory in a file the sandbox cannot read), fail
  that file with `config/outside-read-root`, naming the config files of the
  chain. So would a search that left the readable folders above no read root,
  though none should: every other readable folder is an installed package,
  whose `package.json` ends the search.

Each plugin factory records its module identity on the instances it makes
(§8.4). A plugin instance without one cannot cross, and a sandboxed render that
needs it fails with an error naming the plugin.

## 5. Native permissions

Deno enforces the policy itself. The host computes the read set once per
process and passes it as flags; nothing asks the host during a compile.

```
deno run --no-prompt \
  --allow-read=<read set> --ignore-read \
  --node-modules-dir=manual \
  [--allow-net=<hosts> --allow-import=<hosts>]   # only with allowHttp
  [--no-remote]                                  # without allowHttp
  --unstable-bare-node-builtins --unstable-sloppy-imports \
  <engine>
```

with `DENO_CACHE_DB_MODE=memory` in the engine's environment.

- **Only Jess's settings cross from a config.** A `styles.config` is code, and
  whatever else it holds is not the stylesheet's to read: the host sends only
  the settings Jess defines (`knownSettings`, `packages/config/src/known-settings.ts`).
  Each typed section (`compile`, `input`, `output`, `lint`, `language.less`,
  `language.scss`, and `language.css` / `language.jess`, which read the
  per-file settings core resolves) has a key list there, checked against its
  type, so the build fails when the two drift. Every other key is left out,
  stray top-level ones included, and so is any other `language.<dialect>`
  block. Inside a setting whose value is an object of a fixed shape
  (`sourceMap`), only that shape's keys cross, from a key list checked the
  same way. A setting whose keys the user names (`lint.rules`,
  `lint.diagnostics`, `globalVars`, `modifyVars`) crosses whole, but only
  holding plain data (strings, numbers, booleans, arrays and plain objects of
  them): a function, class instance or `RegExp` in one is refused, and a file
  that needs it fails with `config/outside-read-root`, naming the config.
  Plugin instances cross with the arguments they were made with (§4).
- **No** `--allow-write`, `--allow-run`, `--allow-ffi`, `--allow-sys` or
  `--allow-env`. The CSS returns as data and the host writes the output file.
- **Remote module imports follow the net rule.** Deno 2.9.6 allows an
  `import()` from a default host list (deno.land, jsr.io, esm.sh,
  cdn.jsdelivr.net, raw.githubusercontent.com, …) without `--allow-net`.
  Without `allowHttp`, `--no-remote` refuses every remote module; with it,
  `--allow-import` takes the same hosts as `--allow-net`.
- **`--node-modules-dir=manual` keeps packages to what is installed.** Deno
  otherwise picks how it handles npm packages from the configs above the engine
  script, skipping any inside `node_modules`. A global install has none, so the
  engine could not find its own packages. A `deno.json` with
  `nodeModulesDir: "auto"` above the install had Deno fetch a script's `npm:`
  import with no `--allow-net`, run it, and write `deno.lock` and
  `node_modules/.deno` with no `--allow-write`, and a `package.json` beside that
  `deno.json` had the dependencies it lists fetched before the engine started.
  With this flag a bare import reads the `node_modules` folders above the
  importing file, and an `npm:` import of a package not in them is refused. A
  `package.json` alone resolves imports the same with or without the flag.

  The flag covers npm packages only, and Deno still reads the other settings in
  those configs. The engine's own import map, which gives a script the compiler's
  `@jesscss/core`, takes the names of the `deno.json` `imports` above the install,
  which it would otherwise replace, so that map still applies to
  `@use` scripts, within the read set. Under `allowHttp`, which is opt-in, a
  remote import still has Deno write `deno.lock` beside a `package.json` or
  `deno.json` above the install, and `vendor/` if the `deno.json` asks for it,
  with no `--allow-write`. That holds with or without this flag.
- **The web Cache API's index is kept in memory.** Deno stores `caches` on disk
  by default, needing no write permission, keyed by the main module, which
  every engine shares; a script could leave data there for a later render of
  any project. With `DENO_CACHE_DB_MODE=memory` the index that finds an entry
  lives in the process and ends with it, so a later engine finds nothing
  through `caches`. Deno 2.9.6 still writes each `put()` body to a file under
  `$DENO_DIR/location_data/web_cache/`. Those files are readable by a later
  engine whenever a read root contains `$DENO_DIR`, which the default
  (`~/Library/Caches/deno` on macOS, `~/.cache/deno` on Linux) is under any
  read root at `~` or above. That only lets one compile see what another left,
  which the sandbox does not guard against (§3, one trust domain per
  compiler); it holds a script's own data, not the user's files.
  (`localStorage` is absent on the engine's worker thread.)
- **`--ignore-read`** makes a read outside the set fail with Deno's own
  `NotFound` instead of `NotCapable`. The compile needs this: its config search
  and package resolution probe folders above the roots, and a probe that throws
  instead of reporting "absent" stops the compile. Measured: with `--allow-read`
  alone, the compile stops at the first probe of the cwd.
- A plugin that reads outside the set therefore sees "no such file", the same
  answer as for a file that does not exist, and learns nothing about what is
  there.
- **Environment.** No env permission, so an env read throws Deno's own
  `NotCapable`. The env facts a compile uses (cwd, home and temp paths,
  colour support, `NODE_PATH`, a fixed set of variables) travel in the
  request, and the engine answers the compiler's reads from them.
- The two unstable flags only change module resolution: bare Node built-in
  names (`fs` for `node:fs`) in workspace-linked packages, and `./x.js` for
  `./x.ts` when the compiler runs from its TypeScript sources (a workspace
  test run). Neither grants a permission.
- **The read set** is the read root (§8.2), plus the installed compiler and its
  dependencies where they lie outside it. The read root is whichever of these
  is nearest the top of the filesystem: the folder holding the `node_modules`
  that governs the entry (below), the script root (`jsReadRoot`), and the
  entry stylesheet's folder. Everything under it is readable. Each root is
  passed in its real spelling and in each written spelling the render uses for
  it, because Deno matches paths as written (below).
- **The governing `node_modules`** is the one package resolution lands in.
  Take the nearest `node_modules` above the entry; for each package it lists,
  resolve its real path, and take the parent of the outermost `node_modules`
  folder holding that path. Under npm that is the folder holding
  `node_modules` itself. Under pnpm, whose package folders link into the
  workspace root's `.pnpm` store, it is the workspace root. A stray
  `~/node_modules` above a project with its own `node_modules` does not count.
  A package whose real path is in no `node_modules` (a `link:` or `file:`
  dependency on a sibling checkout) gives no candidate, so a sandboxed render
  cannot read it; the same import compiles in a render without scripts.
- **Candidates on different branches.** When the candidates are not on one
  ancestor chain (an entry folder beside, not inside, the folder its packages
  live in, as with a symlinked `node_modules`), each one nearest the top of its
  own chain is kept as a separate read root. Orchestrator judgment under owner
  delegation, 2026-10-31: a single common ancestor could widen the read set to
  `~` or `/`, wider than the owner's rule intends; disjoint roots are the
  narrowest faithful reading, and dropping one would make the entry or its
  packages unreadable.
- **A different read set needs a different process.** Flags are fixed at spawn,
  so a render whose read set differs from the running process's starts a new
  one. A compiler that renders one project keeps one process. The switch waits
  for every render under the running read set to finish, and while a render
  waits no new one joins the running set: a render never runs in, or is
  stopped by, a process started for another render's read set.

### What the native check does with symlinks and paths

Deno 2.9.6 and 2.7.6, `--allow-read=<root>`, a file `outside/secret.txt` next
to `root/`:

| Access | Result |
|---|---|
| `root/inside.txt` | allowed |
| `root/link-file`, a symlink to `outside/secret.txt` | **allowed** (`Deno.readTextFile` and `node:fs` alike) |
| `root/link-dir/secret.txt`, through a directory symlink to `outside/` | **allowed** |
| `root/../outside/secret.txt` | denied (`..` is normalized first) |
| `/etc/hosts`, `outside/` listing | denied |
| allow-list entry written through a symlink, file read by its real path | denied |
| allow-list entry written as the real path, file read through the symlink | denied |
| `Deno.symlink` inside the root | denied: it needs unscoped read and write |
| a static `import` from a module loaded at runtime, to a file outside the set | denied (`NotFound` with `--ignore-read`) |
| `fs.existsSync` outside the set, `--ignore-read`, Deno 2.9.6 | `false` |
| `fs.existsSync` outside the set, `--ignore-read`, Deno 2.7.6 | throws `NotFound` |

What that means:

- Deno checks the path as written. It does not resolve symlinks, on either
  side. Today's broker resolves every requested path (`realpath`) before it
  checks, so a symlink inside the root that points outside it is denied today
  and allowed natively. That is accepted (§8.3).
- A sandboxed script cannot make such a symlink: creating one needs unscoped
  write permission, which the sandbox never has. Only a symlink already on
  disk can lead outside.
- A stylesheet compiled in Node reads any path. `@import (inline)
  "/abs/path/secret.txt"` copies the file into the CSS today.
- The read set must list each root in the spelling the compile will use, and
  in its canonical spelling, because the two do not match each other.
- Deno 2.7.6 throws from `existsSync` where 2.9.6 returns `false`, so the
  engine needs an exact Deno version.

### Known limitation: the module loader reads any `node_modules`

When a `package.json` sits beside the main module (as it does for the engine,
inside `@jesscss/plugin-js`), Deno 2.9.6 loads a file under any `node_modules`
folder through `require()` and `import()`, whatever `--allow-read` says. An `fs` read of the same file is
denied, and so is a module load outside every `node_modules`. A sandboxed
script can therefore load (and, for JSON, read) files under a `node_modules`
folder outside its read root, though not plain files beside them.

- The broker never saw these loads either: under the broker on `dev`, the same
  `require()` of a JSON file under an unrelated `node_modules` succeeded, while
  an `fs` read of it was denied with "Read access denied by Jess policy."
- `packages/jess-plugin-js/test/deno-loader-channel.test.ts` pins the
  behaviour, so a Deno release that changes it fails the test.
- No broker walls it off (§8.3).

### What remains brokered

Nothing (§8.2, §8.3). Each broker duty and what replaces it:

| Broker duty | Replacement |
|---|---|
| read inside `jsReadRoot` / `node_modules` above it | `--allow-read` |
| deny write, env, run, ffi, sys | not granted; Deno throws `NotCapable` |
| net per `allowHttp` / `allowNetHosts` | `--allow-net=<hosts>`, as remote imports do |
| canonicalize, so a symlink cannot lead out | dropped: Deno's behaviour is accepted (§8.3) |
| grant a package a stylesheet names that resolves outside every root | dropped: the read root decides (§8.2) |

## 6. Deno version

`@jesscss/plugin-js` pins an exact `deno` version (2.9.6 today, from `^2.6.8`)
and runs the binary that dependency installs. An explicit `denoCommand` still
wins, and a Deno on `PATH` remains the fallback when the dependency's binary is
not installed (its install script did not run). Today the plugin prefers any
Deno on `PATH` over the installed one; the table above shows two Deno versions
differ in a behaviour the compile depends on.

## 7. Evidence from the prototype

The closed prototype (jesscss/jess#495, branch `proto/deno-compile`) ran the
whole compile in Deno behind the broker. For this design it was rerun with the
broker replaced by the flags of §5, unchanged otherwise. All numbers are from
one M4 Pro at load averages 9–12, so they are indicative; ratios hold better
than milliseconds.

**Warm, per compile** (marginal: the 20 renders after the first 5, in one
process; 3 interleaved rounds):

| `bootstrap4.less` | per call, broker (today) | whole compile, broker | whole compile, native | in Node, no sandbox | lessc 4.9.1 |
|---|---|---|---|---|---|
| ms | 317–406 | 166–178 | **144–150** | 141–151 | 99 (one run, same load) |

- The CSS was byte-identical in all four jess arms (sha1 `e99dcf2641…`).
- With native permissions the sandboxed compile costs the same as an
  unsandboxed one. The broker cost 15–35 ms per compile.
- The rest of the gap to lessc is the compiler itself, not the sandbox.

**Cold CLI** (`bootstrap4.less`, spawn to exit, median of 9 interleaved runs):

| per call (today) | whole compile, broker | whole compile, native | in Node, no sandbox |
|---|---|---|---|
| 805 ms | 754 ms | 729 ms | 549 ms |

**Deno process cost** (median of 15):

| | ms |
|---|---|
| spawn an empty Deno script to exit | 10.6 |
| spawn Deno, import the compiler, exit | 91 (the import is 71) |
| for comparison: spawn Node, import the compiler, exit | 108 |

The cold sandboxed CLI is ~180 ms slower than the cold unsandboxed one: Deno
loads the compiler a second time and starts cold. The prototype forced every
render into Deno; the routing of §2 adds the Node time to the first boundary on
a cold first render.

**Starting Deno at CLI entry** (measured after the routing landed; not
shipped). An experiment spawned the engine process before the CLI imported the
compiler, with the same read set and flags, and handed it to plugin-js when the
command and arguments matched exactly (killed otherwise; no process outlived the
CLI). Cold CLI on a 16-core mini PC (WSL, Node v24.11.1), median of 21
interleaved runs, ms:

| fixture | dev | prestart | prestart off | lessc 4.x |
|---|---|---|---|---|
| `bootstrap4.less` | 936 | 958 | 953 | 461 |
| `benchmark.less` | 476 | 528 | 485 | 299 |
| a two-rule file | 154 | 212 | 164 | 74 |

- Deno started earlier (spawn at ~88 ms instead of ~154 ms), but its warm-up
  request waited for the read-set scan, which finished at ~218 ms, the moment
  the compile sent its own warm-up and render. The early start bought nothing,
  and a file with no script paid ~45–50 ms for a process it then killed.
- Sending the warm-up as soon as Deno was ready made `bootstrap4.less` 890 ms
  (−52 ms) and cost 3–17 ms on files with no script. Parked.
- Either way the first render inside Deno takes ~550–600 ms (a warm compile
  is ~145 ms on the M4 Pro above). That first render, not the spawn, is the
  cold-start cost.

**Where a cold CLI run goes** (after the relay stopped loading the compiler
and the early read roots became synchronous; M4 Pro, load averages 9–13, so
indicative). Cold CLI, spawn to exit, median of 15 interleaved runs, ms. The
"no engine" arm runs plugins in Node through a measurement-only switch; it is
not a shipping path and only separates the sandbox from the compiler:

| fixture | jess | jess, no engine | lessc 4.9.1 |
|---|---|---|---|
| a one-rule file, no script | 117.6 | 110.6 | 62.9 |
| a one-rule file with one `@plugin` | 222.7 | 110.9 | 67.8 |
| the same, outside the compiler's install | 219.1 (245.5 before it started once) | — | — |
| `bootstrap4.less` | 506.9 | 437.4 | 270.7 |

- The plain path, on the one-rule file: Node starts in 22 ms; the jess import
  is ~34 ms with the compile cache; the render is ~27 ms, of which the first
  parse is 22–23 ms. That first parse is parseman assembling its tables when a
  process first runs a grammar.
- The sandboxed path, on `bootstrap4.less` (timeline inside the process,
  median of 5): the engine is started 7 ms into the render; Deno is ready 42 ms
  after the spawn; its warm-up, which imports the compiler and loads the
  dialect, takes ~57 ms more; the render in Deno takes ~255 ms (in Node,
  266 ms). Of the 42 ms to ready, Deno and its two threads take 15 ms and the
  runtime's import of `@jesscss/core` the other ~28 ms. Inside Deno,
  `@jesscss/core` imports in 20–23 ms and the rest of the compiler in
  28–30 ms; Deno's V8 code cache is already in use (`--no-code-cache` raises
  them to 38 and 41 ms).
- The gap to lessc on `bootstrap4.less` is mostly the compiler's own render
  (~255–266 ms against lessc's ~150 ms first compile); the sandbox adds ~70 ms,
  which is the compiler loading a second time, in Deno.
- Outside the compiler's install the engine used to be started, killed when
  the closure added folders, and started again ~40 ms later (+31 to +44 ms on
  the CLI). It now starts once, after a synchronous closure walk. The
  outside-the-install row is its own A/B (15 interleaved runs, load ~14), in
  which the same file inside the install took 199.8 ms before and 204.8 ms
  after, the same code path.

## 8. Decisions

### 8.1 Stylesheet JavaScript always runs sandboxed, except Jess's own functions

Owner, 2026-10-31: *"It can be unsandboxed if it's one of Jess's distributed
functions (fns package)"*.

`@jesscss/fns` modules run in-process in Node, unsandboxed, as today. Every
other script runs sandboxed in Deno. There is no `jsSandbox: false` opt-out,
and without `@jesscss/plugin-js` a script boundary is refused as today.

### 8.2 The read root

Owner, 2026-10-31: *"Lowest root - either node modules parent root, or script
root, or start stylesheet root"*. Asked whether that means whichever of the
three is nearest the top of the filesystem, the owner answered, 2026-10-31:
*"yes"*.

So the read root is whichever is nearest the filesystem root of: the folder
holding the governing `node_modules`, the script root (`jsReadRoot`), and the
entry stylesheet's folder. Everything under it is readable.

Orchestrator judgment under owner delegation, 2026-10-31: the governing
`node_modules` is the one package resolution actually lands in, as §5 states.
Under pnpm that is the workspace root's `node_modules` (the `.pnpm` store), not
the package's own folder of links. The compiler's own
code is added where it lies outside the root, so the engine can load it.
Include paths are not added; a stylesheet or script outside the root fails in
a sandboxed compile.

### 8.3 Symlinks

Owner, 2026-10-31: *"Accept Deno's behaviour"*.

A symlink inside the read root that points outside it is readable. There is no
broker.

### 8.4 How a plugin instance names its module

Orchestrator judgment under owner delegation, 2026-10-31: each plugin factory
records its module identity, `definePlugin(import.meta.url, 'default', opts =>
new LessPlugin(opts))` or the equivalent, stored on the instance. A plugin
without it cannot cross into a sandboxed compile, and the render fails with an
error that names it.

## 9. Plan

Each step is one PR, measured and merged before the next.

1. This design.
2. Pin the exact Deno version and run the pinned binary (§6). Done: #522.
3. Done: #524 (the engine) and #526 (started ahead of time). The engine: a sandboxed render runs whole in Deno, with native permissions,
   routed by §2, for `render`, `renderToResult` and `renderString`; the CLI
   needs no change beyond the compiler's. Deletes the broker. Measured as §7,
   against `dev` and lessc: `bootstrap4.less` and `benchmark.less`, warm
   (marginal time and instructions, interleaved, with an A/A null) and cold
   (`pnpm run measure:cli:cold-start --fixture bootstrap4`).
4. Delete the per-call worker path, which no route reaches after step 3.
   `DefaultCompiler` declares its module identity, and the plugin-js tests
   drive scripts through the engine.

Every step keeps:

- `bootstrap4.less` CLI output byte-identical;
- `pnpm run compare:less:builds -- --corpus` byte-identical;
- the `@jesscss/plugin-js` suites green, including every existing sandbox
  probe, run against the new path;
- a proof-of-denial test in the pattern of
  `packages/jess-plugin-remote-import/test/deno-net-denial.test.ts`: a
  sandboxed plugin reads a file outside the read set, with every host-side
  check out of the way, and fails with Deno's own error. A positive control
  reads a file inside the set, a symlink probe pins §8.3, and a network
  request without `allowHttp` fails with Deno's own error.
