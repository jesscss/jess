import { describe, it, expect } from 'vitest';
import { Compiler } from '../../src/index.js';

describe('Import URL', () => {
  const compiler = new Compiler();

  it('should handle @import url("file.less")', async () => {
    const lessCode = `
      @import url("test.less");
      
      .test {
        color: red;
      }
    `;

    const css = await compiler.renderString(lessCode, {
      filePath: process.cwd() + '/test/less/import-url.test.less',
      language: 'less'
    });
    expect(css).toContain('.test');
    expect(css).toContain('color: red');
  });

  it('should handle @import url("file.css") as plain CSS import', async () => {
    const lessCode = `
      @import url("test.css");
      
      .test {
        color: red;
      }
    `;

    const css = await compiler.renderString(lessCode, {
      filePath: process.cwd() + '/test/less/import-url.test.less',
      language: 'less'
    });
    expect(css).toContain('@import url("test.css")');
    expect(css).toContain('.test');
    expect(css).toContain('color: red');
  });

  // TODO: URL imports need opt-in domain allowlist. Test should:
  // 1. Allow the domain and verify fetch works
  // 2. Verify that without opt-in, it throws an error
  it.skip('should handle @import url("http://example.com/file.less") as plain CSS import', async () => {
    const lessCode = `
      @import url("http://example.com/file.less");
      
      .test {
        color: red;
      }
    `;

    const css = await compiler.renderString(lessCode, {
      filePath: process.cwd() + '/test/less/import-url.test.less',
      language: 'less'
    });
    expect(css).toContain('@import url("http://example.com/file.less")');
    expect(css).toContain('.test');
    expect(css).toContain('color: red');
  });

  /* A variable names the file, so its quotes are not part of the path. */
  it.each([
    ['@import url(@u);'],
    ['@import url( @u );'],
    ['@import (multiple) url("@{u}");'],
    ['@compose url(@u);']
  ])('imports the file the variable in `%s` names', async (statement) => {
    const render = (source: string): Promise<string> => compiler.renderString(source, {
      filePath: process.cwd() + '/test/less/import-url.test.less',
      language: 'less'
    });
    const imported = await render('@import "test-import.less";');
    expect(imported).not.toBe('');
    await expect(render(`@u: "test-import.less"; ${statement}`)).resolves.toBe(imported);
    await expect(render('@u: "test-import.less"; @import (reference) url(@u);')).resolves.toBe('');
  });

  it('leaves an external URL a variable holds as a CSS import', async () => {
    await expect(compiler.renderString('@u: "https://example.com/a b"; @import url(@u) screen;', { language: 'less' }))
      .resolves.toBe('@import url("https://example.com/a b") screen;\n');
  });

  /* One value prints one way, whichever position it reaches. */
  it.each(['~"https://x/a.css"', 'e("https://x/a.css")', '"https://x/a.css"', '\'https://x/a.css\''])('prints the URL %s as a declaration does', async (value) => {
    const css = await compiler.renderString(`@u: ${value}; @import url(@u); .a { b: url(@u); }`, { language: 'less' });
    const [, imported, declared] = /^@import (.+);\s+\.a \{\s+b: (.+);/.exec(css) ?? [];
    expect(imported).toBeDefined();
    expect(imported).toBe(declared);
  });

  /* Ledger N8. */
  it.each([
    ['@import "a.css";', '@import "a.css?v=1";'],
    ['@import url(a.css);', '@import url(a.css?v=1);'],
    ['@import (css) "a.css?x=1" screen;', '@import "a.css?x=1&v=1" screen;'],
    ['@f: "a"; @import "@{f}.css";', '@import "a.css?v=1";'],
    ['@f: "a.css"; @import (css) "@{f}" screen;', '@import "a.css?v=1" screen;'],
    ['@f: \'a"b\'; @import "@{f}.css";', '@import \'a"b.css?v=1\';'],
    ['@import "https://x.y/css?family=A";', '@import "https://x.y/css?family=A&v=1";'],
    ['@import "//x.y/css" print;', '@import "//x.y/css?v=1" print;'],
    ['@u: "https://x.y/a.css"; @import "@{u}";', '@import "https://x.y/a.css?v=1";'],
    ['@import (css) ~"a.css";', '@import a.css;']
  ])('adds `urlArgs` to %s', async (source, expected) => {
    const withArgs = new Compiler({ language: { less: { urlArgs: 'v=1' } } });
    await expect(withArgs.renderString(source, { language: 'less' })).resolves.toBe(`${expected}\n`);
  });

  it('puts `rootpath` before a name a variable is part of', async () => {
    const withRoot = new Compiler({ language: { less: { rootpath: '/r/' } } });
    await expect(withRoot.renderString('@f: "a"; @import "@{f}.css" print;', { language: 'less' })).resolves.toBe('@import "/r/a.css" print;\n');
  });

  it('writes a remote name as it is without `urlArgs`', async () => {
    await expect(new Compiler().renderString('@import \'https://x.y/css?family=A\';', { language: 'less' })).resolves.toBe('@import \'https://x.y/css?family=A\';\n');
  });
});
