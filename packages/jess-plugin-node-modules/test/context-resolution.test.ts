import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { AbstractPlugin, Context, type ImportRequest } from '@jesscss/core';
import { stylesheet } from '@jesscss/core/ast';
import { NodeModulesPlugin } from '../src/index.js';

class LessParserPlugin extends AbstractPlugin {
  name = 'less-test';
  supportedExtensions = ['.less'];
  parsedPaths: string[] = [];

  tryImport({ specifier }: ImportRequest) {
    return [`${specifier}.less`];
  }

  safeParse(filePath: string) {
    this.parsedPaths.push(filePath);
    return { document: stylesheet([]), errors: [], warnings: [] };
  }
}

describe('NodeModulesPlugin Context resolver protocol', () => {
  it('resolves a bare JSON package import through Context without a core fallback', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'jess-node-modules-context-'));
    const packageDir = path.join(root, 'node_modules', 'bare-context-package');
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(path.join(packageDir, 'tokens.json'), '{"color":"red"}', 'utf8');

    const context = new Context({}, [new NodeModulesPlugin({ basePath: root })]);

    await expect(context.getModule('bare-context-package/tokens.json')).resolves.toMatchObject({
      resolvedPath: realpathSync(path.join(packageDir, 'tokens.json')),
      module: { color: 'red' }
    });
  });

  it('tries the names it is given, and adds no extension of its own', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'jess-node-modules-less-'));
    const packageDir = path.join(root, 'node_modules', 'bare-less-package');
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(path.join(packageDir, 'theme.less'), '.theme { color: red; }', 'utf8');

    const plugin = new NodeModulesPlugin({ basePath: root });

    expect(plugin.resolve(['bare-less-package/theme.less', 'bare-less-package/theme'], root, [])).toEqual([
      realpathSync(path.join(packageDir, 'theme.less')),
      'bare-less-package/theme'
    ]);
  });

  it('routes the name a plugin tries through Context to the parser of the file it is', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'jess-node-modules-context-less-'));
    const packageDir = path.join(root, 'node_modules', 'bare-context-less');
    const themePath = path.join(packageDir, 'theme.less');
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(themePath, '.theme { color: red; }', 'utf8');

    const less = new LessParserPlugin();
    const context = new Context({}, [new NodeModulesPlugin({ basePath: root }), less]);

    await expect(context.getTree('bare-context-less/theme')).resolves.toMatchObject({
      resolvedPath: realpathSync(themePath)
    });
    expect(less.parsedPaths).toEqual([realpathSync(themePath)]);
  });

  it('resolves an installed bare module through Context without a core fallback', async () => {
    const context = new Context({}, [new NodeModulesPlugin({ basePath: process.cwd() })]);

    await expect(context.resolveImportPath('lodash-es')).resolves.toMatchObject({
      resolvedPath: expect.stringContaining('lodash-es')
    });
  });

  it('provides no dialect module path: `#less`/`#sass/*` belong to their dialect plugins', async () => {
    const context = new Context({}, [new NodeModulesPlugin({ basePath: process.cwd() })]);

    await expect(context.getModule('#sass/math')).rejects.toThrow('Import not found');
    await expect(context.getModule('#less')).rejects.toThrow('Import not found');
  });

  it('resolves a mapped remote package URL through the resolver-plugin pipeline', async () => {
    const context = new Context({}, [{
      name: 'remote-map',
      resolve(paths: string | string[]) {
        return (Array.isArray(paths) ? paths : [paths]).map((candidate) => {
          const match = candidate.match(/^https?:\/\/cdn\.jsdelivr\.net\/npm\/([^?#]+)(?:[?#].*)?$/i);
          return match?.[1] ?? candidate;
        });
      }
    }, new NodeModulesPlugin({ basePath: process.cwd() })]);

    await expect(context.resolveImportPath('https://cdn.jsdelivr.net/npm/lodash-es/lodash.js')).resolves.toMatchObject({
      resolvedPath: expect.stringContaining('lodash-es')
    });
  });
});
