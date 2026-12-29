import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { viteAliases } from '../src/vite-aliases.js';

describe('Vite aliases', () => {
  let disk = '';
  let root = '';

  beforeAll(() => {
    disk = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vite-aliases-')));
    root = path.join(disk, 'web');

    /* The project has a folder named like the first one of the disk path. */
    for (const folder of [path.join(disk, 'shared'), path.join(root, 'src'), path.join(root, disk.split(path.sep)[1]!)]) {
      fs.mkdirSync(folder, { recursive: true });
    }
  });

  afterAll(() => {
    fs.rmSync(disk, { recursive: true, force: true });
  });

  it('take `/src` as a folder of the project, and any other path as one of the disk', () => {
    const plugin = viteAliases(root, [{ find: '@shared', replacement: path.join(disk, 'shared') }, { find: '@', replacement: '/src' }]);
    expect(plugin?.renameImport('@/theme')).toBe(path.join(root, 'src/theme'));
    expect(plugin?.renameImport('@shared/theme.less')).toBe(path.join(disk, 'shared/theme.less'));
    expect(plugin?.renameImport('./theme')).toBeUndefined();
  });

  it('need no plugin when Vite has only its own', () => {
    expect(viteAliases(root, [{ find: /^\/?@vite\/env/, replacement: '/@fs/env.mjs' }, { find: /^\/?@vite\/client/, replacement: '/@fs/client.mjs' }])).toBeUndefined();
  });
});
