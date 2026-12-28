import { describe, it, expect } from 'vitest';
import * as path from 'node:path';
import {
  extractImports,
  expandLessImportCandidates,
  expandScssImportCandidates,
  resolveImport
} from '../index.js';

describe('@jesscss/style-resolver', () => {
  it('extracts Less @import with options', () => {
    const src = [
      '@import "import/import-once-test-c";',
      '@import (multiple) "import/import-test-f.less";'
    ].join('\n');
    const imports = extractImports(src, 'less');
    expect(imports.map(i => i.specifier)).toEqual([
      'import/import-once-test-c',
      'import/import-test-f.less'
    ]);
    expect(imports[1]?.options).toEqual(['multiple']);
  });

  it('matches Less candidate expansion (plugin parity)', () => {
    expect(expandLessImportCandidates('foo/bar')).toEqual(['foo/bar.less', 'foo/bar']);
    expect(expandLessImportCandidates('foo/bar.less')).toEqual(['foo/bar.less']);
    expect(expandLessImportCandidates('foo/bar.txt')).toEqual(['foo/bar.txt', 'foo/bar.txt.less']);
  });

  it('matches SCSS candidate expansion (plugin parity)', () => {
    const partials = (...names: string[]) => names.flatMap(name => [path.join('foo', name), path.join('foo', path.dirname(name), `_${path.basename(name)}`)]);
    const names = ['bar.scss', 'bar.sass', 'bar.css', 'bar/index.scss', 'bar/index.sass', 'bar/index.css'];
    expect(expandScssImportCandidates('foo/bar')).toEqual(partials(...names));
    expect(expandScssImportCandidates('foo/bar.v2').slice(0, 2)).toEqual(partials('bar.v2.scss'));
    expect(expandScssImportCandidates('foo/bar.scss')).toEqual(partials('bar.scss'));
    expect(expandScssImportCandidates('foo/bar.scss', true)).toEqual(partials('bar.import.scss', 'bar.scss'));
    expect(expandScssImportCandidates('foo/_bar.css')).toEqual(['foo/_bar.css']);
  });

  it('resolves via loadPaths for scss', () => {
    const fakeFs = {
      exists(p: string) {
        return p.endsWith(path.join('load', 'foo.scss'));
      }
    };
    const r = resolveImport(fakeFs, {
      lang: 'scss',
      fromFilePath: '/proj/a.scss',
      specifier: 'foo',
      config: { loadPaths: ['/proj/load'] }
    });
    expect(r?.filePath).toContain('foo.scss');
  });
});
