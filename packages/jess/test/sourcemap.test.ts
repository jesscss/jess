import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Compiler } from '../src/index.js';

/**
 * Minimal base64-VLQ source-map decoder. Returns every mapping as absolute
 * values so a test can assert that a generated position resolves to the right
 * source FILE + line + column — the multi-file (`@import`) correctness crux.
 */
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

interface DecodedMapping {
  genLine: number; // 0-based
  genColumn: number; // 0-based
  sourceIndex: number;
  sourceLine: number; // 0-based
  sourceColumn: number; // 0-based
}

function decodeMappings(mappings: string): DecodedMapping[] {
  const out: DecodedMapping[] = [];
  let sourceIndex = 0;
  let sourceLine = 0;
  let sourceColumn = 0;
  const lines = mappings.split(';');
  for (let genLine = 0; genLine < lines.length; genLine++) {
    let genColumn = 0;
    const segments = lines[genLine]!.length === 0 ? [] : lines[genLine]!.split(',');
    for (const segment of segments) {
      const fields = decodeVlqSegment(segment);
      genColumn += fields[0]!;
      if (fields.length >= 4) {
        sourceIndex += fields[1]!;
        sourceLine += fields[2]!;
        sourceColumn += fields[3]!;
        out.push({ genLine, genColumn, sourceIndex, sourceLine, sourceColumn });
      }
    }
  }
  return out;
}

function decodeVlqSegment(segment: string): number[] {
  const values: number[] = [];
  let shift = 0;
  let value = 0;
  for (const char of segment) {
    const digit = B64.indexOf(char);
    const continuation = digit & 32;
    value += (digit & 31) << shift;
    if (continuation) {
      shift += 5;
    } else {
      const negate = value & 1;
      value >>= 1;
      values.push(negate ? -value : value);
      value = 0;
      shift = 0;
    }
  }
  return values;
}

interface V3Map {
  version: number;
  sources: string[];
  names: string[];
  mappings: string;
  file?: string;
  sourcesContent?: string[];
}

describe('source map generation (live AST-v2 render path)', () => {
  let dir: string;
  let entry: string;
  let importedPath: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-sourcemap-'));
    importedPath = path.join(dir, 'imported.less');
    entry = path.join(dir, 'entry.less');
    fs.writeFileSync(importedPath, '.imported {\n  color: green;\n}\n');
    fs.writeFileSync(entry, '@import "imported";\n.entry {\n  color: red;\n}\n');
  });

  afterEach(() => {
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('emits the annotation and maps a generated position back to the IMPORTED file', async () => {
    const result = await new Compiler().renderToResult(entry, {
      output: { sourceMap: { outputSourceFiles: true, sourceMapFilename: 'entry.css.map' } }
    });

    // (a) annotation present
    expect(result.css).toContain('/*# sourceMappingURL=entry.css.map */');
    expect(result.sourceMapURL).toBe('entry.css.map');
    expect(result.map).toBeTypeOf('string');

    const map = JSON.parse(result.map!) as V3Map;
    expect(map.version).toBe(3);
    expect(map.names).toEqual([]);

    /*
     * Both files present, relative to the entry's directory (Less 4.x's default
     * `sourceMapBasepath`); outputSourceFiles embeds their content.
     */
    expect(map.sources).toContain('imported.less');
    expect(map.sources).toContain('entry.less');
    expect(map.file).toBe('entry.css');
    expect(map.sourcesContent).toBeDefined();
    const importedSourceIndex = map.sources.indexOf('imported.less');
    expect(map.sourcesContent![importedSourceIndex]).toContain('.imported');

    /*
     * (b) THE CRUX: a generated position resolves to the imported file.
     * `.imported` is emitted verbatim at the top of the output.
     */
    const cssLines = result.css.split('\n');
    const genLine = cssLines.findIndex(line => line.startsWith('.imported'));
    expect(genLine).toBeGreaterThanOrEqual(0);

    const decoded = decodeMappings(map.mappings);
    const importedMappings = decoded.filter(m => m.sourceIndex === importedSourceIndex);
    expect(importedMappings.length).toBeGreaterThan(0);

    // The `.imported` selector: generated line start -> imported.less line 1, col 0.
    const selectorMapping = importedMappings.find(m => m.genLine === genLine && m.genColumn === 0);
    expect(selectorMapping).toBeDefined();
    expect(selectorMapping!.sourceLine).toBe(0); // 0-based line 1
    expect(selectorMapping!.sourceColumn).toBe(0);

    // A declaration inside the imported file (`color: green;` is indented 2 cols).
    const declGenLine = cssLines.findIndex(line => line.includes('color: green'));
    const declMapping = importedMappings.find(m => m.genLine === declGenLine);
    expect(declMapping).toBeDefined();
    expect(declMapping!.sourceLine).toBe(1); // 0-based line 2
    expect(declMapping!.sourceColumn).toBe(2); // after two spaces of indent
  });

  it.each([false, true])('maps the `& { … }` around an imported declaration to the file it is written in (collapseNesting: %s)', async (collapseNesting) => {
    fs.writeFileSync(path.join(dir, 'declares.less'), '.a { order: 1; }\norder: 3;\n');
    const result = await new Compiler().renderToResult(
      { source: '& {\n  @import "declares";\n}\n', filePath: path.join(dir, 'entry.less'), language: 'less' },
      { output: { collapseNesting, sourceMap: true } }
    );
    const map = JSON.parse(result.map!) as V3Map;
    const lines = result.css.split('\n');
    const sourceOf = (text: string) => {
      const { sourceIndex } = decodeMappings(map.mappings).find(mapping => mapping.genLine === lines.indexOf(text))!;
      return path.basename(map.sources[sourceIndex]!);
    };
    expect([sourceOf('.a {'), sourceOf('& {'), sourceOf('  order: 3;')]).toEqual(['declares.less', 'entry.less', 'declares.less']);
  });

  it('honors sourceMapFileInline / disableSourcemapAnnotation / sourceMapRootpath', async () => {
    const inline = await new Compiler().renderToResult(entry, {
      output: { sourceMap: { sourceMapFileInline: true } }
    });
    expect(inline.css).toMatch(/sourceMappingURL=data:application\/json;base64,[A-Za-z0-9+/=]+/);

    const disabled = await new Compiler().renderToResult(entry, {
      output: { sourceMap: { sourceMapFilename: 'x.map', disableSourcemapAnnotation: true } }
    });
    expect(disabled.css).not.toContain('sourceMappingURL');
    expect(disabled.map).toBeTypeOf('string'); // map still produced for external write

    const rooted = await new Compiler().renderToResult(entry, {
      output: { sourceMap: { sourceMapRootpath: 'assets', sourceMapBasepath: dir } }
    });
    const rootedMap = JSON.parse(rooted.map!) as V3Map;
    expect(rootedMap.sources).toContain('assets/imported.less');
    expect(rootedMap.sources).toContain('assets/entry.less');

    /* Less 4.x defaults: `<output>.map`, appended with no trailing newline. */
    const defaulted = await new Compiler().renderToResult(entry, { output: { sourceMap: true } });
    expect(defaulted.css.endsWith('}\n/*# sourceMappingURL=entry.css.map */')).toBe(true);
    const fromString = await new Compiler().renderToResult({ source: '.a { color: red; }', language: 'less' }, {
      output: { sourceMap: true }
    });
    expect(fromString.css).not.toContain('sourceMappingURL');
    expect(JSON.parse(fromString.map!).file).toBe('output.css');
  });

  /* Less 4.x `source-map-builder.js`: `removeBasepath(this.sourceMapURL)`. */
  it('strips sourceMapBasepath from the annotation URL as from every source', async () => {
    const explicit = await new Compiler().renderToResult(entry, {
      output: { sourceMap: { sourceMapBasepath: dir, sourceMapURL: path.join(dir, 'maps', 'entry.css.map') } }
    });
    expect(explicit.css.endsWith('/*# sourceMappingURL=maps/entry.css.map */')).toBe(true);
    expect(explicit.sourceMapURL).toBe('maps/entry.css.map');

    /* The default basepath, the input file's directory, is stripped too. */
    const defaulted = await new Compiler().renderToResult(entry, {
      output: { sourceMap: { sourceMapURL: path.join(dir, 'entry.css.map') } }
    });
    expect(defaulted.sourceMapURL).toBe('entry.css.map');

    /* Windows separators: Less normalizes the basepath and the map filename to `/`. */
    const windows = await new Compiler().renderToResult(entry, {
      output: { sourceMap: { sourceMapBasepath: 'C:\\site', sourceMapFilename: 'C:\\site\\css\\entry.css.map' } }
    });
    expect(windows.sourceMapURL).toBe('css/entry.css.map');

    const elsewhere = await new Compiler().renderToResult(entry, {
      output: { sourceMap: { sourceMapBasepath: dir, sourceMapURL: '../maps/entry.css.map' } }
    });
    expect(elsewhere.sourceMapURL).toBe('../maps/entry.css.map');
  });

  describe('a source outside the basepath folder', () => {
    let sub: string;

    /* `subx` starts with the name of the entry's folder, `sub`. */
    beforeEach(() => {
      sub = path.join(dir, 'sub');
      fs.mkdirSync(sub);
      fs.mkdirSync(path.join(dir, 'subx'));
      fs.writeFileSync(path.join(dir, 'subx', 'x.less'), '.x {\n  color: green;\n}\n');
      fs.writeFileSync(path.join(sub, 'main.less'), '@import "../subx/x";\n.m {\n  color: red;\n}\n');
    });

    const mapOf = async (sourceMap: true | { sourceMapBasepath?: string; sourceMapRootpath?: string; sourceMapURL?: string }) => {
      const { map, sourceMapURL } = await new Compiler().renderToResult(path.join(sub, 'main.less'), { output: { sourceMap } });
      return { sources: (JSON.parse(map!) as V3Map).sources, sourceMapURL };
    };

    it('is a relative path from it', async () => {
      const relative = ['../subx/x.less', 'main.less'];
      expect((await mapOf(true)).sources).toEqual(relative);
      expect((await mapOf({ sourceMapBasepath: sub })).sources).toEqual(relative);
      expect((await mapOf({ sourceMapBasepath: `${sub}/` })).sources).toEqual(relative);
      expect((await mapOf({ sourceMapBasepath: path.join(dir, 'subx') })).sources).toEqual(['x.less', '../sub/main.less']);
    });

    it('follows the rootpath', async () => {
      expect((await mapOf({ sourceMapRootpath: 'dev-files' })).sources).toEqual(['dev-files/../subx/x.less', 'dev-files/main.less']);
    });

    it('reads a relative basepath from the working directory', async () => {
      expect((await mapOf({ sourceMapBasepath: path.relative(process.cwd(), dir) })).sources).toEqual(['subx/x.less', 'sub/main.less']);
    });

    it('leaves a map URL in a folder that only starts with the basepath whole', async () => {
      const url = path.join(dir, 'subx', 'main.css.map');
      expect((await mapOf({ sourceMapBasepath: sub, sourceMapURL: url })).sourceMapURL).toBe(url);
    });

    it('names text rendered for a relative file path from its folder, and text with no file as it is', async () => {
      const text = { source: '.a { color: red; }', language: 'less' };
      const named = await new Compiler().renderToResult({ ...text, filePath: 'less-files/v.less' }, { output: { sourceMap: true } });
      expect(JSON.parse(named.map!)).toMatchObject({ sources: ['v.less'] });
      const unnamed = await new Compiler().renderToResult({ ...text, extension: '.less' }, { output: { sourceMap: { sourceMapBasepath: sub } } });
      expect(JSON.parse(unnamed.map!)).toMatchObject({ sources: ['virtual.less'] });
    });
  });

  /* A source no mapping names (an import that only defines variables) is neither listed nor embedded. */
  it('embeds sourcesContent only for sources a mapping names', async () => {
    fs.writeFileSync(path.join(dir, 'vars.less'), '@c: red;\n');
    fs.writeFileSync(entry, '@import "vars";\n.entry {\n  color: @c;\n}\n');
    const result = await new Compiler().renderToResult(entry, {
      output: { sourceMap: { outputSourceFiles: true } }
    });
    expect(JSON.parse(result.map!)).toMatchObject({
      sources: ['entry.less'],
      sourcesContent: [fs.readFileSync(entry, 'utf8')]
    });
  });

  it('is zero-cost when off: no annotation and byte-identical to a bare render', async () => {
    const off = await new Compiler().renderToResult(entry, {});
    expect(off.css).not.toContain('sourceMappingURL');
    expect(off.map).toBeUndefined();
    expect(off.sourceMapURL).toBeUndefined();

    const bare = await new Compiler().render(entry, {});
    expect(bare).toBe(off.css);
  });
});
