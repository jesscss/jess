#!/usr/bin/env node
/**
 * Prove that the alpha release set works as a consumer sees it.
 *
 * This deliberately does not use the workspace package manager after packing:
 * every Jess package comes from an npm-style tarball in an empty temporary
 * project. That catches workspace links, missing `files` entries, invalid
 * workspace-protocol rewriting, package-closure omissions, and runtime imports
 * a manifest does not declare, which source tests cannot see.
 *
 * It is intentionally version-agnostic. The alpha release scripts resolve the
 * final lockstep version later; `pnpm pack` rewrites workspace dependencies in
 * each tarball to the manifests' current common version, and npm installs the
 * complete local tarball set together.
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findUndeclaredRuntimeImports, getAlphaReleasePlan } from './release-utils.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const allowlistPath = path.join(rootDir, 'scripts/release/alpha-allowlist.json');
const plan = getAlphaReleasePlan({ rootDir, allowlistPath });

const keep = process.argv.includes('--keep');

const PARSER_SHARED_CONSUMERS = new Set([
  '@jesscss/css-parser',
  '@jesscss/less-parser',
  '@jesscss/scss-parser',
  '@jesscss/jess-parser'
]);

function fail(message) {
  throw new Error(message);
}

function run(command, args, cwd, options = {}) {
  const rendered = [command, ...args].join(' ');
  console.log(`\n$ ${rendered}`);
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    ...options
  });
  if (result.error) {
    fail(`${rendered} failed to start: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    fail(`${rendered} failed with ${result.status ?? 'unknown exit'}${output ? `:\n${output}` : ''}`);
  }
  return result;
}

function writeJson(filePath, value) {
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function readPackedManifest(tarball, { quiet = false } = {}) {
  const result = spawnSync('tar', ['-xOf', tarball, 'package/package.json'], {
    cwd: rootDir,
    encoding: 'utf8',
    shell: process.platform === 'win32'
  });
  if (result.error || result.status !== 0) {
    if (!quiet) {
      fail(`Unable to read packed manifest ${tarball}: ${result.error?.message ?? result.stderr ?? 'tar failed'}`);
    }
    return null;
  }
  return JSON.parse(result.stdout);
}

function assert(condition, message) {
  if (!condition) {
    fail(message);
  }
}

function assertPackedManifest(pkg, tarball, expectedVersion) {
  const manifest = readPackedManifest(tarball);
  assert(manifest.name === pkg.name, `${tarball}: expected ${pkg.name}, got ${manifest.name ?? '(unnamed)'}`);
  assert(
    manifest.version === expectedVersion,
    `${pkg.name}: packed ${manifest.version ?? '(missing version)'}, expected ${expectedVersion}`
  );

  /* npm rejects a provenance publish whose manifest does not name this repository. */
  assert(
    manifest.repository?.url === 'git+https://github.com/jesscss/jess.git',
    `${pkg.name}: packed repository.url is ${manifest.repository?.url ?? '(missing)'}; npm needs git+https://github.com/jesscss/jess.git to accept provenance`
  );

  /*
   * npm does not install devDependencies for a normal consumer, but it does
   * publish their metadata. A local path here is still a broken release
   * artifact: it leaks a workstation path to every registry consumer and makes
   * `npm install --include=dev` impossible outside this checkout. Check every
   * dependency section, not just the runtime installation graph.
   */
  for (const sectionName of ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies']) {
    const section = manifest[sectionName];
    if (!section || typeof section !== 'object') {
      continue;
    }
    for (const [name, specifier] of Object.entries(section)) {
      assert(
        !String(specifier).startsWith('workspace:'),
        `${pkg.name}: packed ${sectionName}.${name} still uses ${specifier}`
      );
      assert(
        !String(specifier).startsWith('link:'),
        `${pkg.name}: packed ${sectionName}.${name} still uses ${specifier}`
      );
    }
  }

  /*
   * The consumer install below is npm's flat tree, where every tarball is
   * hoisted beside every other: a parser that imports parser-shared without
   * declaring it still resolves. Assert the declaration directly.
   */
  if (PARSER_SHARED_CONSUMERS.has(pkg.name)) {
    assert(
      manifest.dependencies?.['@jesscss/parser-shared'] === expectedVersion,
      `${pkg.name}: packed dependencies must carry @jesscss/parser-shared@${expectedVersion}`
    );
  }

  /*
   * npm and Yarn run a dependency's install hooks in the consumer's tree, where
   * only the published `files` exist. The consumer install below passes
   * `--ignore-scripts`, so it cannot see a hook that fails there: a
   * `postinstall` running an unpublished workspace script broke every npm
   * install of `@jesscss/scss-parser`. No Jess package needs code to run at
   * install, so a packed hook is a release defect, not a case to inspect.
   */
  for (const hook of ['preinstall', 'install', 'postinstall']) {
    assert(
      manifest.scripts?.[hook] === undefined,
      `${pkg.name}: packed scripts.${hook} runs at consumer install: ${manifest.scripts?.[hook]}`
    );
  }

  /*
   * MIT requires the notice to travel with every copy. Packages without their
   * own LICENSE get the workspace root's from `pnpm pack`/`pnpm publish`;
   * check the tarball rather than trusting that implicit copy. No shell: the
   * path goes to tar as one argument, and Windows tar ends lines with CRLF.
   */
  const listing = spawnSync('tar', ['-tzf', tarball], { encoding: 'utf8' });
  assert(
    !listing.error && listing.status === 0,
    `${pkg.name}: cannot list ${tarball}: ${listing.error?.message ?? listing.stderr}`
  );
  assert(
    listing.stdout.split(/\r?\n/u).includes('package/LICENSE'),
    `${pkg.name}: packed tarball has no LICENSE`
  );
}

function packageDirFor(pkgName) {
  if (pkgName.startsWith('@')) {
    const [scope, name] = pkgName.split('/');
    return path.join(scope, name);
  }
  return pkgName;
}

function assertConsumerPackagesAreReal(consumerDir, pkgNames) {
  const modulesDir = path.join(consumerDir, 'node_modules');
  const repoReal = realpathSync.native(rootDir);
  for (const name of pkgNames) {
    const installed = path.join(modulesDir, packageDirFor(name));
    assert(existsSync(installed), `consumer install omitted ${name}`);
    assert(!lstatSync(installed).isSymbolicLink(), `consumer install linked ${name} instead of unpacking it`);
    const resolved = realpathSync.native(installed);
    assert(
      !resolved.startsWith(`${repoReal}${path.sep}`) && resolved !== repoReal,
      `consumer resolves ${name} into the Jess workspace: ${resolved}`
    );
  }

  const pending = [modulesDir];
  while (pending.length > 0) {
    const current = pending.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const candidate = path.join(current, entry.name);
      if (entry.isSymbolicLink()) {
        const resolved = realpathSync.native(candidate);
        assert(
          !resolved.startsWith(`${repoReal}${path.sep}`) && resolved !== repoReal,
          `consumer symlink resolves into the Jess workspace: ${candidate} -> ${resolved}`
        );
      } else if (entry.isDirectory()) {
        pending.push(candidate);
      }
    }
  }
}

/*
 * npm hoists every tarball to the top of this one flat tree, so a package that
 * imports a dependency it never declares still loads here, and fails for a
 * consumer with a strict (pnpm, Yarn PnP) install. Check the declarations
 * against the shipped files instead.
 */
function assertRuntimeImportsDeclared(consumerDir, pkgNames) {
  const problems = pkgNames.flatMap((name) => {
    const installed = path.join(consumerDir, 'node_modules', packageDirFor(name));
    const manifest = JSON.parse(readFileSync(path.join(installed, 'package.json'), 'utf8'));
    return [...findUndeclaredRuntimeImports(installed, manifest)].map(([dependency, files]) =>
      `${name} imports ${dependency} (${files.join(', ')}) without declaring it`);
  });
  assert(
    problems.length === 0,
    `packed packages import dependencies missing from their dependencies, optionalDependencies and peerDependencies:\n- ${problems.join('\n- ')}`
  );
}

function writeConsumerChecks(consumerDir, packageNames) {
  const imports = path.join(consumerDir, 'imports.mjs');
  const cli = path.join(consumerDir, 'cli.mjs');
  const optionalPlugin = path.join(consumerDir, 'plugin-js.mjs');

  writeFileSync(imports, `
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const specifiers = ${JSON.stringify(packageNames.flatMap((name) => {
  if (name === '@jesscss/parser-shared') {
    return [
      '@jesscss/parser-shared/recognition',
      '@jesscss/parser-shared/unknown-at-rule',
      '@jesscss/parser-shared/pseudo-consts'
    ];
  }
  if (name === '@jesscss/css-parser') {
    return [name, '@jesscss/css-parser/grammar', '@jesscss/css-parser/grammar/base'];
  }
  return [name];
}), null, 2)};
for (const specifier of specifiers) {
  const cjs = require(specifier);
  const esm = await import(specifier);
  assert.ok(cjs, \`CJS import returned nothing for \${specifier}\`);
  assert.ok(esm, \`ESM import returned nothing for \${specifier}\`);
}

const cjsJess = require('jess');
const esmJess = await import('jess');
assert.equal(typeof cjsJess.Compiler, 'function');
assert.equal(typeof esmJess.Compiler, 'function');

console.log(\`ESM/CJS entrypoints ok for \${specifiers.length} packed specifiers\`);
`.trimStart());

  writeFileSync(cli, `
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const consumer = process.cwd();
const bin = path.join(consumer, 'node_modules', '.bin');
const jess = path.join(bin, process.platform === 'win32' ? 'jess.cmd' : 'jess');
const fixture = path.join(consumer, 'fixtures');
mkdirSync(fixture, { recursive: true });

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: fixture,
    encoding: 'utf8',
    ...options
  });
  if (result.error) throw result.error;
  return result;
}

assert.ok(existsSync(jess), 'packed install did not expose jess');
assert.ok(!existsSync(path.join(bin, process.platform === 'win32' ? 'lessc.cmd' : 'lessc')),
  'the jess package must not expose the Less-owned lessc command');

const help = run(jess, ['--help']);
assert.equal(help.status, 0, help.stderr);
assert.match(help.stdout, /Usage: jess <input> \\[output\\] \\[options\\]/u);

const installed = JSON.parse(readFileSync(path.join(consumer, 'node_modules', 'jess', 'package.json'), 'utf8'));
const version = run(jess, ['--version']);
assert.equal(version.status, 0, version.stderr);
assert.equal(version.stdout, \`\${installed.version}\\n\`);

writeFileSync(path.join(fixture, 'dep.less'), '.dep { color: blue; }\\n');
writeFileSync(path.join(fixture, 'entry.less'), '@import "./dep.less";\\n.entry { color: red; }\\n');
const cssOut = path.join(fixture, 'entry.css');
const jessFile = run(jess, ['entry.less', cssOut]);
assert.equal(jessFile.status, 0, jessFile.stderr);
const css = readFileSync(cssOut, 'utf8');
assert.match(css, /\\.dep/u);
assert.match(css, /color: blue/u);
assert.match(css, /\\.entry/u);
assert.match(css, /color: red/u);

writeFileSync(path.join(fixture, 'bad.less'), '.broken { color: }\\n.next {\\n');
const bad = run(jess, ['bad.less']);
assert.notEqual(bad.status, 0, 'jess accepted malformed input');
assert.ok(bad.stderr.trim().length > 0, 'jess emitted no malformed-input diagnostic');

console.log('packed jess command, file/import, and malformed-input paths ok');
`.trimStart());

  /*
   * plugin-js is an optional runtime capability. Install it from its tarball
   * and prove the clean consumer reaches its deliberate missing-Deno gate,
   * rather than silently falling back to Node execution. This stays deterministic
   * even where a system Deno happens to be installed.
   */
  writeFileSync(optionalPlugin, `
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import jsPlugin, { JsPlugin } from '@jesscss/plugin-js';

assert.equal(typeof jsPlugin, 'function');
assert.equal(typeof JsPlugin, 'function');
const fixture = path.join(process.cwd(), 'plugin-js-fixture');
mkdirSync(fixture, { recursive: true });
const pluginFile = path.join(fixture, 'plugin.js');
writeFileSync(pluginFile, 'registerPlugin({ install: function() {} });\\n');
const plugin = jsPlugin({
  denoCommand: path.join(fixture, 'missing-deno-binary'),
  jsReadRoot: fixture
});
await assert.rejects(
  () => plugin.renderInEngine({
    compiler: { module: import.meta.resolve('jess'), exportName: 'Compiler' },
    compilerOptions: {},
    method: 'render',
    args: [pluginFile],
    entryDir: fixture,
    jsReadRoot: fixture
  }),
  /Deno runtime is required/u
);
plugin.dispose();
console.log('packed optional plugin-js has the expected sandbox-runtime gate');
`.trimStart());

  return { imports, cli, optionalPlugin };
}

function main() {
  if (plan.errors.length > 0) {
    fail(`Alpha publish-set validation failed:\n- ${plan.errors.join('\n- ')}`);
  }
  const versions = new Set(plan.packages.map(pkg => pkg.manifest.version));
  assert(
    versions.size === 1,
    `Packed-consumer proof requires the lockstep release set; found ${[...versions].join(', ')}`
  );
  const version = [...versions][0];
  assert(version, 'Alpha publish set has no version.');

  const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'jess-alpha-packed-consumer-'));
  const packDir = path.join(tempRoot, 'packs');
  const consumerDir = path.join(tempRoot, 'consumer');
  try {
    for (const dir of [packDir, consumerDir]) {
      // mkdirSync only creates inside this script's exact mkdtemp root.
      mkdirSync(dir, { recursive: true });
    }

    const tarballs = new Map();
    for (const name of plan.publishOrder) {
      const pkg = plan.packagesByName.get(name);
      assert(pkg, `No package metadata for allowlisted ${name}`);
      run('pnpm', ['pack', '--pack-destination', packDir], pkg.dir);
      const expected = path.join(packDir, `${name.replace('@', '').replace('/', '-')}-${version}.tgz`);

      /*
       * pnpm's filename escaping is documented for unscoped names, but scoped
       * names have changed format across pnpm versions. Find the new tarball by
       * inspecting its manifest rather than relying on a filename convention.
       */
      const candidates = readdirSync(packDir)
        .map(file => path.join(packDir, file))
        .filter(file => file.endsWith('.tgz'));
      const tarball = candidates.find((file) => {
        try {
          return readPackedManifest(file, { quiet: true })?.name === name;
        } catch {
          return false;
        }
      });
      assert(tarball, `pnpm pack did not produce a tarball for ${name} (expected near ${expected})`);
      assertPackedManifest(pkg, tarball, version);
      tarballs.set(name, tarball);
    }

    const dependencies = Object.fromEntries(plan.publishOrder.map(name => [
      name,
      `file:${path.relative(consumerDir, tarballs.get(name))}`
    ]));
    writeJson(path.join(consumerDir, 'package.json'), {
      name: 'jess-alpha-packed-consumer-proof',
      private: true,
      version: '0.0.0',
      type: 'module',
      dependencies
    });

    run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--omit=dev'], consumerDir);
    assertConsumerPackagesAreReal(consumerDir, plan.publishOrder);
    assertRuntimeImportsDeclared(consumerDir, plan.publishOrder);
    const checks = writeConsumerChecks(consumerDir, plan.publishOrder);
    run(process.execPath, [checks.imports], consumerDir);
    run(process.execPath, [checks.cli], consumerDir);
    run(process.execPath, [checks.optionalPlugin], consumerDir);
    console.log(`\nPacked alpha consumer proof passed (${plan.publishOrder.length} package tarballs at ${version}).`);
  } finally {
    if (keep) {
      console.log(`Kept packed consumer fixture: ${tempRoot}`);
    } else {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }
}

try {
  await main();
} catch (error) {
  console.error(`\nPacked alpha consumer proof failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
