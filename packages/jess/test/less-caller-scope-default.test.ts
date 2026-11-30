import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Compiler } from '../src/index.js';

/**
 * Ledger R19 (owner 2026-11-30): a `.less` mixin body reads its caller's
 * variable only when its own definition chain has none, and only in a legacy
 * document. Unset, `allowCallerScope` is on in a legacy document and off in a
 * modern one (`@use`, `@compose`, `@expose`, ledger P36); an explicit value
 * always wins. The mode of the document that DEFINES the mixin decides.
 */

const tempDirs: string[] = [];

afterEach(() => {
  for (const directory of tempDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function project(...files: Array<[name: string, source: string]>): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-caller-scope-'));
  tempDirs.push(directory);
  for (const [name, source] of files) {
    fs.writeFileSync(path.join(directory, name), source, 'utf8');
  }
  return directory;
}

/** `#less` is a trusted built-in module; no script runtime is involved. */
function compiler(collapseNesting: boolean): Compiler {
  const created = new Compiler({ output: { collapseNesting } });
  created['createJsPluginProxy'] = () => undefined;
  return created;
}

const CALLER_ONLY = '.m() { v: @x; }\n.y { @x: 1; .m(); }\n';
const BOTH = '@x: 0;\n.m() { v: @x; }\n.y { @x: 1; .m(); }\n';

describe.each([true, false])('Less caller scope default (R19), collapseNesting: %s', (collapseNesting) => {
  const less = (source: string, allowCallerScope?: boolean) => compiler(collapseNesting).renderString(source, {
    extension: '.less',
    ...(allowCallerScope === undefined ? {} : { config: { compile: { allowCallerScope } } })
  });

  it('legacy, unset: the body reads the caller when its definition chain has no binding', async () => {
    await expect(less(CALLER_ONLY)).resolves.toBe('.y {\n  v: 1;\n}\n');
  });

  it('legacy, unset: the definition chain wins over the caller', async () => {
    await expect(less(BOTH)).resolves.toBe('.y {\n  v: 0;\n}\n');
  });

  it.each(['@use "#less";', '@expose z;\n@z: 1;'])('modern (%s), unset: the body does not read the caller', async (directive) => {
    await expect(less(`${directive}\n${CALLER_ONLY}`)).rejects.toMatchObject({ code: 'resolve/name-not-found' });
  });

  it('modern, explicit true: the body reads the caller', async () => {
    await expect(less(`@use "#less";\n${CALLER_ONLY}`, true)).resolves.toBe('.y {\n  v: 1;\n}\n');
  });

  it('legacy, explicit false: the body does not read the caller', async () => {
    await expect(less(CALLER_ONLY, false)).rejects.toMatchObject({ code: 'resolve/name-not-found' });
  });

  it('legacy, strict: strict counts as an explicit false', async () => {
    await expect(compiler(collapseNesting).renderString(CALLER_ONLY, { extension: '.less', config: { compile: { strict: true } } }))
      .rejects.toMatchObject({ code: 'resolve/name-not-found' });
  });

  it('a legacy partial imported into a modern document keeps its caller read', async () => {
    const directory = project(
      ['legacy.less', '.m() { v: @x; }\n'],
      ['entry.less', '@use "#less";\n@import "./legacy.less";\n.y { @x: 1; .m(); }\n']
    );
    await expect(compiler(collapseNesting).render(path.join(directory, 'entry.less'))).resolves.toBe('.y {\n  v: 1;\n}\n');
  });

  it('a modern partial imported into a legacy document stays hermetic', async () => {
    const directory = project(
      ['modern.less', '@use "#less";\n.m() { v: @x; }\n'],
      ['entry.less', '@import "./modern.less";\n.y { @x: 1; .m(); }\n']
    );
    await expect(compiler(collapseNesting).render(path.join(directory, 'entry.less')))
      .rejects.toMatchObject({ code: 'resolve/name-not-found' });
  });
});
