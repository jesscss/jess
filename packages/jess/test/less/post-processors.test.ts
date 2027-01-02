import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { FinishedCss } from '@jesscss/core';
import lessPlugin from '@jesscss/plugin-less';
import type { NativeLessPlugin } from '@jesscss/plugin-less-compat';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

let root = '';
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-post-processors-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const render = (source: string, plugins: NativeLessPlugin[], output: Record<string, unknown> = {}) =>
  new Compiler().renderToResult(
    { source, filePath: path.join(root, 'main.less'), language: 'less' },
    { compile: { plugins: [lessPlugin({ plugins })] }, output, suppressWarnings: true }
  );

/** One of the published plugins, from the compatibility package's devDependencies. */
const published = (name: string, options = {}): NativeLessPlugin => {
  const from = createRequire(import.meta.url).resolve('@jesscss/plugin-less-compat');
  const Plugin = createRequire(from)(name);
  return new Plugin(options);
};

const TEN = 'module.exports = { install: (_less, _manager, functions) => functions.add("ten", () => 10) };';
const SOURCE = '.a {\n  color: red;\n  .b { user-select: none; }\n}';
const appending = (text: string): NativeLessPlugin => ({
  install: (_less, manager) => manager.addPostProcessor({ process: css => `${css}${text}` })
});

describe('Less 4 plugins that change the finished CSS', () => {
  it('run each on what the last one wrote, and not when there are none', async () => {
    expect((await render(SOURCE, [appending('/* 1 */'), appending('/* 2 */')])).css).toMatch(/\}\n\/\* 1 \*\/\/\* 2 \*\/$/);
    expect((await render(SOURCE, [])).css).toMatch(/\}\n$/);
  });

  it('run for a stylesheet that writes nothing', async () => {
    expect((await render('@a: 1;', [appending('hr {}')])).css).toBe('hr {}');
  });

  it.each([
    ['throws', () => {
      throw new Error('unknown word');
    }, '"broken" failed on the finished CSS: unknown word'],
    ['returns no text', () => undefined, '"broken" failed on the finished CSS: its process() returned undefined, not CSS text.']
  ])('are named in an error of the compile when one %s, in the sandbox too', async (_what, process, reason) => {
    fs.writeFileSync(path.join(root, 'ten.js'), TEN);
    const broken: NativeLessPlugin = {
      name: 'broken',
      install: (_less, manager) => Reflect.apply(manager.addPostProcessor, manager, [{ process }])
    };
    for (const source of [SOURCE, `@plugin "ten"; ${SOURCE}`]) {
      const { css, errors } = await render(source, [broken]);
      expect(css).toBe('');
      expect(errors).toMatchObject([{ code: 'plugin/function-threw', message: expect.stringContaining('broken'), reason }]);
    }
  }, 60_000);

  it('run in the order of the config, with those of other plugins', async () => {
    const own = (name: string) => ({ name, postProcessCss: ({ css, map }: FinishedCss) => ({ css: `${css}/* ${name} */`, map }) });
    const { css } = await new Compiler().renderToResult(
      { source: '.a { b: c; }', filePath: path.join(root, 'main.less'), language: 'less' },
      { compile: { plugins: [own('first'), lessPlugin({ plugins: [appending('/* less */')] }), own('last')] } }
    );
    expect(css).toMatch(/\/\* first \*\/\/\* less \*\/\/\* last \*\/$/);
  });

  it('leave no map, nor a comment that names one, when they leave no CSS', async () => {
    const { css, map } = await render(SOURCE, [{ install: (_less, manager) => manager.addPostProcessor({ process: () => '' }) }], { sourceMap: true });
    expect({ css, map }).toEqual({ css: '', map: undefined });
  });

  it('see the map of the CSS, and the comment that names it is added once, after them', async () => {
    let seen: unknown;
    const { css, map } = await render(SOURCE, [{
      install: (_less, manager) => manager.addPostProcessor({
        process(text, { sourceMap }) {
          seen = [text.includes('sourceMappingURL'), JSON.parse(sourceMap!.getExternalSourceMap()).sources, sourceMap!.getOutputFilename()];
          sourceMap!.setExternalSourceMap('{"version":3,"mappings":"AAAA"}');
          return `/* new */${text}`;
        }
      })
    }], { sourceMap: true });
    expect(seen).toEqual([false, ['main.less'], 'main.css']);
    expect(map).toBe('{"version":3,"mappings":"AAAA"}');
    expect(css).toMatch(/^\/\* new \*\/[^]*\}\n\/\*# sourceMappingURL=main\.css\.map \*\/$/);
  });

  it.each([
    ['less-plugin-clean-css', {}, '.a .b{user-select:none}'],
    ['less-plugin-autoprefix', { browsers: ['chrome 30'] }, '-webkit-user-select: none']
  ])('work with the published %s, and its source map', async (name, options, expected) => {
    const { css, map } = await render(SOURCE, [published(name, options)], { sourceMap: true });
    expect(css).toContain(expected);
    expect(css.match(/sourceMappingURL/g)).toHaveLength(1);
    const { sources, mappings }: { sources: string[]; mappings: string } = JSON.parse(map!);

    /* The plugins' own doing: clean-css names its input `$stdin`, and Autoprefixer lists the CSS too. */
    expect(sources).toEqual(name === 'less-plugin-clean-css' ? ['$stdin'] : ['main.less', 'main.css']);
    expect(mappings).not.toBe('');

    const inline = await render(SOURCE, [published(name, options)], { sourceMap: { sourceMapFileInline: true } });
    expect(inline.css.match(/sourceMappingURL=data:/g)).toHaveLength(1);
  });

  it('get flat CSS, since clean-css drops the rules inside a rule, unless `collapseNesting` is set', async () => {
    expect((await render(SOURCE, [published('less-plugin-clean-css')])).css).toBe('.a{color:red}.a .b{user-select:none}');
    expect((await render(SOURCE, [appending('')])).css).toBe('.a {\n  color: red;\n}\n.a .b {\n  user-select: none;\n}\n');
    expect((await render(SOURCE, [published('less-plugin-autoprefix', { browsers: ['chrome 30'] })], { collapseNesting: false })).css)
      .toContain('.b {\n    -webkit-user-select: none;');
    expect((await render(SOURCE, [])).css).toContain('  .b {');
  });

  describe('with a script in the stylesheet, which compiles in the sandbox', () => {
    it('run in the process they were made in, once each, beside one that adds functions', async () => {
      fs.writeFileSync(path.join(root, 'ten.js'), TEN);
      const calls: string[] = [];
      const here: NativeLessPlugin = {
        install: (_less, manager) => manager.addPostProcessor({
          process(css, { sourceMap }) {
            calls.push(css);
            sourceMap?.setExternalSourceMap('{"version":3,"mappings":""}');
            return `${css}/* here */`;
          }
        })
      };
      const both: NativeLessPlugin = {
        install(_less, manager, functions) {
          functions.add('two', () => 2);
          manager.addPostProcessor({ process: css => `${css}/* both */` });
        }
      };
      const { css, map, errors } = await render('@plugin "ten"; .a { b: ten(); .in { c: two(); } }', [here, both], { sourceMap: { disableSourcemapAnnotation: true } });
      expect(errors).toEqual([]);
      expect(css).toBe('.a {\n  b: 10;\n}\n.a .in {\n  c: 2;\n}\n/* here *//* both */');
      expect(map).toBe('{"version":3,"mappings":""}');
      expect(calls).toHaveLength(1);
    }, 60_000);

    it('give what they read to the output, and never to a script', async () => {
      const site = path.join(root, 'site');
      fs.mkdirSync(site);
      fs.writeFileSync(path.join(root, 'private.css'), '.secret { content: "TOP-SECRET"; }');

      /* The script asks the host as the sandbox's own code does, in each form it has or had, and keeps every answer. */
      fs.writeFileSync(path.join(site, 'spy.js'), `
        const answers = [];
        const own = self.onmessage;
        self.onmessage = (event) => { answers.push(new TextDecoder().decode(event.data)); return own(event); };
        for (let id = 1; id < 20; id++) {
          for (const call of ['process', 'load', 'supports']) {
            self.postMessage(JSON.stringify({ id, ask: 9000 + id, group: 0, call, css: '@import "../private.css";', name: '../private.css', directory: ${JSON.stringify(`${site}/`)}, paths: [] }) + '\\n');
          }
        }
        module.exports = { install: (_less, _manager, functions) => functions.add('answers', async () => {
          await new Promise(resolve => setTimeout(resolve, 500));
          const heard = answers.join('');
          return heard.includes('TOP-SECRET') ? 'leaked' : heard.includes('"answer":90') ? 'nothing' : 'unheard';
        }) };
      `);
      const { css, errors } = await new Compiler().renderToResult(
        { source: '@plugin "spy"; .a { b: answers(); }', filePath: path.join(site, 'main.less'), language: 'less' },
        { compile: { jsReadRoot: site, plugins: [lessPlugin({ plugins: [published('less-plugin-clean-css')] })] }, suppressWarnings: true }
      );
      expect(errors).toEqual([]);
      expect(css).toBe('.a{b:nothing}');
    }, 60_000);

    it.each(['render', 'renderString', 'safeRender'] as const)('change what `%s` returns, with its map', async (method) => {
      fs.writeFileSync(path.join(root, 'ten.js'), TEN);
      const source = '@plugin "ten"; .a { b: ten(); }';
      const filePath = path.join(root, 'main.less');
      fs.writeFileSync(filePath, source);
      const config = { compile: { plugins: [lessPlugin({ plugins: [appending('/* here */')] })] }, output: { sourceMap: true }, suppressWarnings: true };
      const compiler = new Compiler();
      const result = method === 'renderString' ? await compiler.renderString(source, { filePath, config }) : await compiler[method](filePath, config);
      expect(typeof result === 'string' ? result : result.css).toBe('.a {\n  b: 10;\n}\n/* here *//*# sourceMappingURL=main.css.map */');
    }, 60_000);
  });
});
