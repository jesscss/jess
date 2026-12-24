import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TextDocument } from 'vscode-languageserver-textdocument';
import {
  CompletionItemKind,
  DiagnosticSeverity,
  Position,
  SymbolKind
} from 'vscode-languageserver-types';
import { LINT_RULE_NAMES } from '@jesscss/diagnostics-core';
import { createEngine } from '../engine.js';
import { SEMANTIC_TOKEN_TYPES } from '../cst-syntactic.js';

function createDocument(languageId: string, content: string): TextDocument {
  return TextDocument.create(`file:///test.${languageId}`, languageId, 1, content);
}

describe('JessLanguageServiceEngine', () => {
  describe('completions', () => {
    it('suggests CSS property names inside a block', () => {
      const engine = createEngine();
      const doc = createDocument('css', 'a { col }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const completions = engine.getCompletions(doc.uri, Position.create(0, 5));
      const labels = completions.items.map(i => i.label);
      expect(labels).toContain('color');
      expect(labels).not.toContain('col');
    });

    it('suggests CSS type selectors at stylesheet root', () => {
      const engine = createEngine();
      const doc = createDocument('css', 'ma');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const completions = engine.getCompletions(doc.uri, Position.create(0, 2));
      const main = completions.items.find(item => item.label === 'main');

      expect(main).toMatchObject({
        kind: CompletionItemKind.Class,
        detail: 'CSS type selector'
      });
    });

    it('suggests document-local class selectors in selector context', () => {
      const engine = createEngine();
      const doc = createDocument('css', '.card { color: red; }\n.ca');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const completions = engine.getCompletions(doc.uri, Position.create(1, 3));
      const card = completions.items.find(item => item.label === '.card');

      expect(card).toMatchObject({
        kind: CompletionItemKind.Class,
        detail: 'CSS class selector'
      });
    });

    it('keeps selector completions out of declaration property context', () => {
      const engine = createEngine();
      const doc = createDocument('css', 'a { ma }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const completions = engine.getCompletions(doc.uri, Position.create(0, 6));
      const labels = completions.items.map(i => i.label);
      expect(labels).toContain('margin');
      expect(labels).not.toContain('main');
    });

    it('suggests document-local class selectors for nested SCSS selectors', () => {
      const engine = createEngine();
      const doc = createDocument('scss', '.card { color: red; .ca { } }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const completions = engine.getCompletions(doc.uri, Position.create(0, 23));
      const labels = completions.items.map(i => i.label);
      expect(labels).toContain('.card');
    });

    it('suggests at-rules when typing @', () => {
      const engine = createEngine();
      const doc = createDocument('css', '@med');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const completions = engine.getCompletions(doc.uri, Position.create(0, 4));
      const labels = completions.items.map(i => i.label);
      expect(labels).toContain('@media');
    });

    it('suggests property values after colon', () => {
      const engine = createEngine();
      const doc = createDocument('css', 'a { display: bl }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const completions = engine.getCompletions(doc.uri, Position.create(0, 16));
      const labels = completions.items.map(i => i.label);
      expect(labels).toContain('block');
    });

    it('suggests Less variables', () => {
      const engine = createEngine();
      const doc = createDocument('less', '@primary: red;\na { color: @pr }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const completions = engine.getCompletions(doc.uri, Position.create(1, 14));
      const labels = completions.items.map(i => i.label);
      expect(labels).toContain('@primary');
    });

    it('suggests SCSS variables', () => {
      const engine = createEngine();
      const doc = createDocument('scss', '$primary: red;\na { color: $pr }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const completions = engine.getCompletions(doc.uri, Position.create(1, 14));
      const labels = completions.items.map(i => i.label);
      expect(labels).toContain('$primary');
    });
  });

  describe('hover', () => {
    it('shows hover for property names', () => {
      const engine = createEngine();
      const doc = createDocument('css', 'a { color: red; }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const hover = engine.getHover(doc.uri, Position.create(0, 5));
      expect(hover).not.toBeNull();
      expect(hover?.contents).toBeDefined();
      if (hover && 'value' in hover.contents) {
        expect(hover.contents.value).toContain('color');
      }
    });

    it('shows hover for at-rules', () => {
      const engine = createEngine();
      const doc = createDocument('css', '@media screen {}');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const hover = engine.getHover(doc.uri, Position.create(0, 1));
      expect(hover).not.toBeNull();
      if (hover && 'value' in hover.contents) {
        expect(hover.contents.value).toContain('@media');
      }
    });

    it('shows hover for property values', () => {
      const engine = createEngine();
      const doc = createDocument('css', 'a { display: block; }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      // Position at "block" value (after the colon and space)
      const hover = engine.getHover(doc.uri, Position.create(0, 18));
      expect(hover).not.toBeNull();
      if (hover && 'value' in hover.contents) {
        expect(hover.contents.value).toContain('block');
      }
    });
  });

  describe('navigation', () => {
    it('finds definition of Less variable', () => {
      const engine = createEngine();
      const doc = createDocument('less', '@primary: red;\na { color: @primary; }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const def = engine.findDefinition(doc.uri, Position.create(1, 14));
      expect(def).not.toBeNull();
      expect(def?.uri).toBe(doc.uri);
    });

    it('finds references of Less variable', () => {
      const engine = createEngine();
      const doc = createDocument('less', '@primary: red;\na { color: @primary; }\nb { background: @primary; }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      // Position on a reference, not the declaration
      const refs = engine.findReferences(doc.uri, Position.create(1, 14));
      expect(refs.length).toBeGreaterThan(0);
    });

    it('finds definition of SCSS variable', () => {
      const engine = createEngine();
      const doc = createDocument('scss', '$primary: red;\na { color: $primary; }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const def = engine.findDefinition(doc.uri, Position.create(1, 14));
      expect(def).not.toBeNull();
      expect(def?.uri).toBe(doc.uri);
    });

    describe('cross-file navigation', () => {
      let tempDir: string;

      afterEach(() => {
        if (tempDir && fs.existsSync(tempDir)) {
          fs.rmSync(tempDir, { recursive: true, force: true });
        }
      });

      it('finds Less variable definition across files', () => {
        tempDir = fs.mkdtempSync(path.join(process.cwd(), 'test-'));
        const varsFile = path.join(tempDir, 'vars.less');
        const mainFile = path.join(tempDir, 'main.less');

        fs.writeFileSync(varsFile, '@primary: red;\n@secondary: blue;');
        fs.writeFileSync(mainFile, '@import "vars";\n.a { color: @primary; }');

        const engine = createEngine();
        const mainUri = String(pathToFileURL(mainFile));
        engine.open(mainUri, 'less', 1, fs.readFileSync(mainFile, 'utf-8'));

        // Position at @primary reference in main.less
        const def = engine.findDefinition(mainUri, Position.create(1, 14));
        expect(def).not.toBeNull();
        expect(def?.uri).toBe(String(pathToFileURL(varsFile)));
        expect(def?.range.start.line).toBe(0);
      });

      it('finds Less variable references across files', () => {
        tempDir = fs.mkdtempSync(path.join(process.cwd(), 'test-'));
        const varsFile = path.join(tempDir, 'vars.less');
        const mainFile = path.join(tempDir, 'main.less');

        fs.writeFileSync(varsFile, '@primary: red;');
        fs.writeFileSync(mainFile, '@import "vars";\n.a { color: @primary; }\n.b { background: @primary; }');

        const engine = createEngine();
        const varsUri = String(pathToFileURL(varsFile));
        engine.open(varsUri, 'less', 1, fs.readFileSync(varsFile, 'utf-8'));
        const mainUri = String(pathToFileURL(mainFile));
        engine.open(mainUri, 'less', 1, fs.readFileSync(mainFile, 'utf-8'));

        // Position at @primary declaration in vars.less (on the variable name, not the @)
        const refs = engine.findReferences(varsUri, Position.create(0, 2));
        expect(refs.length).toBeGreaterThanOrEqual(3); // declaration + 2 references in main.less
        const mainRefs = refs.filter(r => r.uri === mainUri);
        expect(mainRefs.length).toBe(2);
      });

      it('finds SCSS variable definition across files', () => {
        tempDir = fs.mkdtempSync(path.join(process.cwd(), 'test-'));
        const varsFile = path.join(tempDir, '_vars.scss');
        const mainFile = path.join(tempDir, 'main.scss');

        fs.writeFileSync(varsFile, '$primary: red;\n$secondary: blue;');
        fs.writeFileSync(mainFile, '@import "vars";\n.a { color: $primary; }');

        const engine = createEngine();
        const mainUri = String(pathToFileURL(mainFile));
        engine.open(mainUri, 'scss', 1, fs.readFileSync(mainFile, 'utf-8'));

        // Position at $primary reference in main.scss
        const def = engine.findDefinition(mainUri, Position.create(1, 14));
        expect(def).not.toBeNull();
        expect(def?.uri).toBe(String(pathToFileURL(varsFile)));
        expect(def?.range.start.line).toBe(0);
      });

      it('finds a definition in an imported file that starts with a byte order mark', () => {
        tempDir = fs.mkdtempSync(path.join(process.cwd(), 'test-'));
        const varsFile = path.join(tempDir, 'vars.less');
        fs.writeFileSync(varsFile, '\uFEFF@primary: red;');

        const engine = createEngine();
        const mainUri = String(pathToFileURL(path.join(tempDir, 'main.less')));
        engine.open(mainUri, 'less', 1, '@import "vars";\n.a { color: @primary; }');

        const def = engine.findDefinition(mainUri, Position.create(1, 14));
        expect(def?.uri).toBe(String(pathToFileURL(varsFile)));
        expect(def?.range.start).toEqual(Position.create(0, 0));
      });

      it('finds SCSS variable references across files', () => {
        tempDir = fs.mkdtempSync(path.join(process.cwd(), 'test-'));
        const varsFile = path.join(tempDir, '_vars.scss');
        const mainFile = path.join(tempDir, 'main.scss');

        fs.writeFileSync(varsFile, '$primary: red;');
        fs.writeFileSync(mainFile, '@import "vars";\n.a { color: $primary; }\n.b { background: $primary; }');

        const engine = createEngine();
        const varsUri = String(pathToFileURL(varsFile));
        engine.open(varsUri, 'scss', 1, fs.readFileSync(varsFile, 'utf-8'));
        const mainUri = String(pathToFileURL(mainFile));
        engine.open(mainUri, 'scss', 1, fs.readFileSync(mainFile, 'utf-8'));

        // Position at $primary declaration in _vars.scss (on the variable name, not the $)
        const refs = engine.findReferences(varsUri, Position.create(0, 2));
        expect(refs.length).toBeGreaterThanOrEqual(3); // declaration + 2 references in main.scss
        const mainRefs = refs.filter(r => r.uri === mainUri);
        expect(mainRefs.length).toBe(2);
      });

      it.skip('finds Less mixin definition across files', () => {
        tempDir = fs.mkdtempSync(path.join(process.cwd(), 'test-'));
        const mixinsFile = path.join(tempDir, 'mixins.less');
        const mainFile = path.join(tempDir, 'main.less');

        fs.writeFileSync(mixinsFile, '.button() { color: red; }');
        fs.writeFileSync(mainFile, '@import "mixins";\n.a { .button(); }');

        const engine = createEngine();
        const mixinsUri = String(pathToFileURL(mixinsFile));
        const mainUri = String(pathToFileURL(mainFile));

        // Open both files to ensure import graph is built
        engine.open(mixinsUri, 'less', 1, fs.readFileSync(mixinsFile, 'utf-8'));
        engine.open(mainUri, 'less', 1, fs.readFileSync(mainFile, 'utf-8'));

        /*
         * Position at .button() reference in main.less
         * Line 1 is ".a { .button(); }", try position on "button" (column 7)
         */
        const def = engine.findDefinition(mainUri, Position.create(1, 7));
        expect(def).not.toBeNull();
        expect(def?.uri).toBe(mixinsUri);
        expect(def?.range.start.line).toBe(0);
      });
    });
  });

  describe('diagnostics', () => {
    it('reports parse errors', () => {
      const engine = createEngine();
      const doc = createDocument('css', 'a { color: }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri);
      expect(diagnostics.length).toBeGreaterThan(0);
    });

    it('does not report trailing whitespace or comments as unexpected input', () => {
      for (const lang of ['css', 'less', 'scss', 'jess']) {
        const engine = createEngine();
        const doc = createDocument(lang, '.a { color: red; }\n/* end */\n');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(engine.getDiagnostics(doc.uri).map(d => d.code), lang).not.toContain('parse/parser');

        engine.change(doc.uri, 2, `${doc.getText()}\n  `);
        expect(engine.getDiagnostics(doc.uri).map(d => d.code), `${lang} after an edit`).not.toContain('parse/parser');
      }
    });

    it('underlines removed Less backtick values without losing the remaining document', () => {
      const engine = createEngine();
      const input = '.legacy { value: `1 + 1`; }\n.after { color: red; }';
      const doc = createDocument('less', input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri);
      const diagnostic = diagnostics.find(
        item => item.code === 'parse/unsupported-inline-javascript'
      );

      expect(diagnostic).toMatchObject({
        source: 'jess',
        message:
          'Inline JavaScript was removed in Less v5. Move it to a module loaded with @use.',
        severity: DiagnosticSeverity.Error
      });
      expect(diagnostic).toBeDefined();
      expect(input.slice(
        doc.offsetAt(diagnostic!.range.start),
        doc.offsetAt(diagnostic!.range.end)
      )).toBe('`1 + 1`');
      expect(diagnostics.some(item => item.code === 'parse/parser')).toBe(false);
      expect(engine.getDocumentSymbols(doc.uri).some(symbol => symbol.name === '.after')).toBe(true);
    });

    it.each([
      ['parse/leading-separator-value', '@p: /img/icon.svg;\n.after { color: red; }', '/img/icon.svg'],
      ['parse/uncalled-mixin-reference', '.legacy { p: .a; }\n.after { color: red; }', '.a'],
      ['parse/important-on-mixin-reference', '@foo: .a !important;\n.after { color: red; }', '!important'],
      ['parse/important-on-mixin-reference', '@foo: #ns.a ! important;\n.after { color: red; }', '! important'],
      ['parse/invalid-mixin-argument', '.legacy { .t(@a: 1, @b: 2; 3); }\n.after { color: red; }', '@b: 2']
    ])('underlines a rejected Less construct (%s) without losing the document', (code, input, underlined) => {
      const engine = createEngine();
      const doc = createDocument('less', input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri);
      const diagnostic = diagnostics.find(item => item.code === code);

      expect(diagnostic).toMatchObject({ source: 'jess', severity: DiagnosticSeverity.Error });
      expect(input.slice(
        doc.offsetAt(diagnostic!.range.start),
        doc.offsetAt(diagnostic!.range.end)
      )).toBe(underlined);
      expect(diagnostics.some(item => item.code === 'parse/parser')).toBe(false);
      expect(engine.getDocumentSymbols(doc.uri).some(symbol => symbol.name === '.after')).toBe(true);
    });

    /* A `*` with nothing on its left is the same punctuation-led value (ledger P33), named as the compiler names it. */
    it('names a leading `*` as the compiler does', () => {
      const engine = createEngine();
      const input = '@t: * [.notice];\n.after { color: red; }';
      const doc = createDocument('less', input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostic = engine.getDiagnostics(doc.uri).find(item => item.code === 'parse/leading-separator-value');

      expect(diagnostic).toMatchObject({ message: expect.stringMatching(/^A Less value cannot start with "\*"\./), severity: DiagnosticSeverity.Error });
      expect(input.slice(doc.offsetAt(diagnostic!.range.start), doc.offsetAt(diagnostic!.range.end))).toBe('* [.notice]');
    });

    /* SCSS and `.jess` read a punctuation-led value as Less does; each as the compiler names it. */
    it.each([
      ['scss', 'parse/leading-separator-value', '$t: * [.notice];\n.after { color: red; }', '* [.notice]', 'A value cannot start with "*".'],
      ['jess', 'parse/leading-separator-value', '$t: * [.notice];\n.after { color: red; }', '* [.notice]', 'A value cannot start with "*".'],
      ['jess', 'parse/arithmetic-outside-expression', '.grid { gap: 2 * 4px; }\n.after { color: red; }', '*', '`*` multiplies only inside $( … ).']
    ] as const)('%s: underlines %s without losing the document', (language, code, input, underlined, message) => {
      const engine = createEngine();
      const doc = createDocument(language, input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri);
      const diagnostic = diagnostics.find(item => item.code === code);

      expect(diagnostic).toMatchObject({ message: expect.stringContaining(message), severity: DiagnosticSeverity.Error });
      expect(input.slice(doc.offsetAt(diagnostic!.range.start), doc.offsetAt(diagnostic!.range.end))).toBe(underlined);
      expect(diagnostics.some(item => item.code === 'parse/parser')).toBe(false);
      expect(engine.getDocumentSymbols(doc.uri).some(symbol => symbol.name === '.after')).toBe(true);
    });

    /* The compiler's `css/legacy-ie-syntax` error, at the same place: the declaration (owner 2026-10-16). */
    it.each([
      ['css', 'a {\n  filter: alpha(opacity=50);\n}\n'],
      ['scss', 'a {\n  filter: alpha(opacity=50);\n}\n'],
      ['jess', 'a {\n  filter: alpha(opacity=50);\n}\n'],
      ['css', 'a {\n  filter: progid:DX.Microsoft.Blur(pixelradius=2);\n}\n'],
      ['less', 'a {\n  filter: progid:DX.Microsoft.Blur(pixelradius=2);\n}\n'],
      ['scss', 'a {\n  filter: progid:DX.Microsoft.Blur(pixelradius=2);\n}\n'],
      ['jess', 'a {\n  filter: progid:DX.Microsoft.Blur(pixelradius=2);\n}\n']
    ])('reports legacy IE syntax (%s: %s) at the declaration', (languageId, input) => {
      const engine = createEngine();
      const doc = createDocument(languageId, input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri).filter(item => item.code === 'css/legacy-ie-syntax');

      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]).toMatchObject({ source: 'jess', severity: DiagnosticSeverity.Error });
      expect(diagnostics[0]!.message.startsWith('Legacy IE syntax is not supported')).toBe(true);
      expect(diagnostics[0]!.range.start).toEqual({ line: 1, character: 2 });
      expect(engine.getDiagnostics(doc.uri).some(item => item.code === 'parse/parser')).toBe(false);
    });

    it('does not report a Less `=` comparison in a call argument as legacy IE syntax', () => {
      const engine = createEngine();
      const doc = createDocument('less', 'a {\n  filter: alpha(opacity=50);\n}\n');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      expect(engine.getDiagnostics(doc.uri).some(item => item.code === 'css/legacy-ie-syntax')).toBe(false);
    });

    /* Ledger P49: what selector() cannot capture parses and is an error (P45). */
    it.each([
      ['less', 'parse/selector-capture-argument', '.legacy { a: selector(1px); }\n.after { color: red; }', '1px'],
      ['less', 'parse/selector-capture-argument', '.legacy { a: selector(.a, @x); }\n.after { color: red; }', ', @x'],
      ['less', 'parse/selector-capture-argument', '.legacy { a: selector(); }\n.after { color: red; }', 'selector()'],
      ['less', 'parse/selector-capture-argument', '.legacy { a: selector( ); }\n.after { color: red; }', 'selector( )'],
      ['less', 'parse/selector-capture-argument', '.legacy { a: selector(.a:is(@{t})); }\n.after { color: red; }', '@{t}'],
      ['less', 'parse/selector-capture-argument', '.legacy { a: selector(.a:not(@{t})); }\n.after { color: red; }', '@{t}'],
      ['jess', 'parse/selector-capture-argument', '.legacy { a: selector( .a, 1px ); }\n.after { color: red; }', ', 1px'],
      ['jess', 'parse/selector-capture-argument', '.legacy { a: selector($x); }\n.after { color: red; }', '$x']
    ])('underlines %s %s without losing the document', (languageId, code, input, underlined) => {
      const engine = createEngine();
      const doc = createDocument(languageId, input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri);
      const diagnostic = diagnostics.find(item => item.code === code);

      expect(diagnostic).toMatchObject({ source: 'jess', severity: DiagnosticSeverity.Error });
      expect(input.slice(
        doc.offsetAt(diagnostic!.range.start),
        doc.offsetAt(diagnostic!.range.end)
      )).toBe(underlined);
      expect(diagnostics.filter(item => item.code === 'parse/parser' || item.code === 'css/invalid-value-punctuation')).toEqual([]);
      expect(engine.getDocumentSymbols(doc.uri).some(symbol => symbol.name === '.after')).toBe(true);
    });

    it.each([
      ['less', '.x { a: selector(.a > .b ~ .c, &.d, [x^=y]); }'],
      ['jess', '.x { a: selector(.a > .b ~ .c, &.d, [x^=y]); }'],
      ['less', '.x { a: selector(.a:hover, .b::before, .c:nth-child(2n), .d:is(.e), :root, .f:lang(en)); }'],
      ['less', '.x { a: selector(.a:is(1px)); }'],
      ['less', '.x { a: selector(.a:is()); }'],
      ['jess', '.x { a: selector(.a:is(1px)); }'],
      ['jess', '.x { a: selector(.a:hover, .b::before, .c:nth-child(2n), .d:is(.e), :root); }'],
      ['less', '@supports selector(.a ~ .b) { .x { c: d; } }'],
      ['less', '.x { c: if(supports(selector(.a ~ .b)): x; else: y); }'],
      ['css', '.x { a: selector(1px); }'],
      ['scss', '.x { a: selector(1px); }']
    ])('reports no selector-capture or punctuation error for %s %s', (languageId, input) => {
      const engine = createEngine();
      const doc = createDocument(languageId, input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      expect(engine.getDiagnostics(doc.uri).filter(item => String(item.code).includes('selector-capture') || item.code === 'css/invalid-value-punctuation')).toEqual([]);
    });

    /*
     * The compiler's `css/forgiving-selector-item` warning, at the same place:
     * the `:is()` / `:where()` item that is not a selector (Selectors 4 §16.1).
     */
    it.each([
      ['css', '.card:is(.active, 1px) { color: red; }', '1px'],
      ['less', '.card:is(.active, 1px) { color: red; }', '1px'],
      ['scss', '.card:is(.active, 1px) { color: red; }', '1px'],
      ['jess', '.card:is(.active, 1px) { color: red; }', '1px'],
      ['less', '.x { a: selector(.a:is(1px)); }', '1px'],
      ['css', '.a:where( 1px ) { color: red; }', '1px'],
      ['css', '.a:is(.b 1px) { color: red; }', '.b 1px'],
      ['css', '.a:is(> .b) { color: red; }', '> .b'],
      ['less', '.a:is(.b, @{x} 1px) { color: red; }', '@{x} 1px']
    ])('warns at the forgiven item (%s: %s)', (languageId, input, underlined) => {
      const engine = createEngine();
      const doc = createDocument(languageId, input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri).filter(item => item.code === 'css/forgiving-selector-item');
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]).toMatchObject({ source: 'jess', severity: DiagnosticSeverity.Warning });
      expect(diagnostics[0]!.message.startsWith(`\`${underlined}\` is not a selector; browsers ignore it here`)).toBe(true);
      expect(input.slice(doc.offsetAt(diagnostics[0]!.range.start), doc.offsetAt(diagnostics[0]!.range.end))).toBe(underlined);
      expect(engine.getDiagnostics(doc.uri).filter(item => item.severity === DiagnosticSeverity.Error)).toEqual([]);
    });

    it('warns at an empty item beside another', () => {
      const engine = createEngine();
      const input = '.a:is(.b,,.c) { color: red; }';
      const doc = createDocument('css', input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri).filter(item => item.code === 'css/forgiving-selector-item');
      expect(diagnostics.map(item => [doc.offsetAt(item.range.start), doc.offsetAt(item.range.end)])).toEqual([[9, 10]]);
      expect(diagnostics[0]!.message.startsWith('An empty item is not a selector; browsers ignore it here')).toBe(true);
    });

    it.each([
      ['css', '.a:is() { color: red; }'],
      ['css', '.x:is(.a, .b) { color: red; }']
    ])('does not warn for a forgiving list of selectors (%s: %s)', (languageId, input) => {
      const engine = createEngine();
      const doc = createDocument(languageId, input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      expect(engine.getDiagnostics(doc.uri).filter(item => item.code === 'css/forgiving-selector-item')).toEqual([]);
    });

    /* The compiler's `css/invalid-value-punctuation` error, at the same place: the declaration (ledger P48). */
    it.each([
      ['css', 'a {\n  x: color.mix(red, blue);\n}\n', '.'],
      ['less', 'a {\n  x: color.mix(red, blue);\n}\n', '.'],
      ['less', 'a {\n  x: foo(a=b=c);\n}\n', '='],
      ['less', 'a {\n  x: (a==b);\n}\n', '=='],
      ['scss', 'a {\n  x: a~b;\n}\n', '~'],
      ['jess', 'a {\n  x: foo(a==b);\n}\n', '=='],
      ['css', 'a {\n  color: var(--brand, $primary);\n}\n', '$'],
      ['jess', 'a {\n  margin: var(--gap, a.b);\n}\n', '.']
    ])('reports invalid value punctuation (%s: %s) at the declaration', (languageId, input, delim) => {
      const engine = createEngine();
      const doc = createDocument(languageId, input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri).filter(item => item.code === 'css/invalid-value-punctuation');

      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]).toMatchObject({ source: 'jess', severity: DiagnosticSeverity.Error });
      expect(diagnostics[0]!.message.startsWith(`\`${delim}\` is not valid in any CSS value`)).toBe(true);
      expect(diagnostics[0]!.range.start).toEqual({ line: 1, character: 2 });
      expect(engine.getDiagnostics(doc.uri).some(item => item.code === 'parse/parser')).toBe(false);
    });

    it.each([
      ['less', 'a {\n  x: foo(a=b);\n  y: ~"a.b";\n}\n'],
      ['scss', '@use "sass:color";\na {\n  x: color.mix(red, blue);\n}\n'],
      ['css', 'a {\n  --x: a.b~c;\n  y: attr(ns|foo);\n}\n'],
      ['css', 'a {\n  --y: var(--x, a.b);\n  width: attr(data-w type(<length>), 0px);\n  color: var(--brand, red);\n}\n']
    ])('does not report punctuation the dialect gives meaning (%s: %s)', (languageId, input) => {
      const engine = createEngine();
      const doc = createDocument(languageId, input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      expect(engine.getDiagnostics(doc.uri).some(item => item.code === 'css/invalid-value-punctuation')).toBe(false);
    });

    it('recovers an unfinished Less backtick value at the declaration boundary', () => {
      const engine = createEngine();
      const input = '.legacy { value: `1 + 1; }\n.after { color: red; }';
      const doc = createDocument('less', input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri);
      const diagnostic = diagnostics.find(
        item => item.code === 'parse/unsupported-inline-javascript'
      );

      expect(diagnostic).toBeDefined();
      expect(input.slice(
        doc.offsetAt(diagnostic!.range.start),
        doc.offsetAt(diagnostic!.range.end)
      )).toBe('`1 + 1');
      expect(diagnostics.some(item => item.code === 'parse/parser')).toBe(false);
      expect(engine.getDocumentSymbols(doc.uri).some(symbol => symbol.name === '.after')).toBe(true);
    });

    it('recovers unfinished Less backticks at nested value boundaries', () => {
      const engine = createEngine();
      const input = [
        '.legacy {',
        '  function-value: fn(`function);',
        '  calc-value: calc(`calc);',
        '  --custom-group: fn(`custom);',
        '}',
        '@legacy foo`header { color: red; }',
        '.after { color: red; }'
      ].join('\n');
      const doc = createDocument('less', input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri);
      const backticks = diagnostics.filter(
        item => item.code === 'parse/unsupported-inline-javascript'
      );

      expect(backticks.map(diagnostic => input.slice(
        doc.offsetAt(diagnostic.range.start),
        doc.offsetAt(diagnostic.range.end)
      ))).toEqual(['`function', '`calc', '`custom', '`header ']);
      expect(diagnostics.some(item => item.code === 'parse/parser')).toBe(false);
      expect(engine.getDocumentSymbols(doc.uri).some(symbol => symbol.name === '.after')).toBe(true);
    });

    it('underlines a complete multiline Less backtick as one construct', () => {
      const engine = createEngine();
      const input = [
        '.legacy {',
        '  value: `(function(){var x = 1 + 1;',
        '    return x})()`;',
        '}',
        '.after { color: red; }'
      ].join('\n');
      const doc = createDocument('less', input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri);
      const backticks = diagnostics.filter(
        item => item.code === 'parse/unsupported-inline-javascript'
      );

      expect(backticks.map(diagnostic => input.slice(
        doc.offsetAt(diagnostic.range.start),
        doc.offsetAt(diagnostic.range.end)
      ))).toEqual(['`(function(){var x = 1 + 1;\n    return x})()`']);
      expect(diagnostics.some(item => item.code === 'parse/parser')).toBe(false);
      expect(engine.getDocumentSymbols(doc.uri).some(symbol => symbol.name === '.after')).toBe(true);
    });

    it('underlines an interpolation-bearing Less backtick without losing later symbols', () => {
      const engine = createEngine();
      const input = '@a: `@{b}`;\n.after { color: red; }';
      const doc = createDocument('less', input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri);
      const backticks = diagnostics.filter(
        item => item.code === 'parse/unsupported-inline-javascript'
      );

      expect(backticks.map(diagnostic => input.slice(
        doc.offsetAt(diagnostic.range.start),
        doc.offsetAt(diagnostic.range.end)
      ))).toEqual(['`@{b}`']);
      expect(diagnostics.some(item => item.code === 'parse/parser')).toBe(false);
      expect(engine.getDocumentSymbols(doc.uri).some(symbol => symbol.name === '.after')).toBe(true);
    });

    it('underlines complete Less JavaScript units without losing later symbols', () => {
      const engine = createEngine();
      const input = [
        '.legacy {',
        '  escaped: `1 + \\`tick\\``;',
        '  statements: `let x = 1; x`;',
        '  label: `let x = 1; label: x`;',
        '  object-label: `let x = 1; obj: {a: 1}`;',
        '  function-label: fn(`let x = 1; label: x`);',
        '  calc-label: calc(`let x = 1; label: x`);',
        '  --custom-label: `let x = 1; label: x`;',
        '  object: `{a: 1, b: 2}`;',
        '  comma: `a, b`;',
        '  regex: `/[;})]/.test(value)`;',
        '  division: `a / b`;',
        '  continued-string: `"a\\',
        'b"`;',
        '}',
        '@legacy `{a: 1}` { color: red; }',
        '@legacy-label `let x = 1; label: x` { color: blue; }',
        '.after { color: red; }'
      ].join('\n');
      const doc = createDocument('less', input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri);
      const backticks = diagnostics.filter(
        item => item.code === 'parse/unsupported-inline-javascript'
      );

      expect(backticks.map(diagnostic => input.slice(
        doc.offsetAt(diagnostic.range.start),
        doc.offsetAt(diagnostic.range.end)
      ))).toEqual([
        '`1 + \\`tick\\``',
        '`let x = 1; x`',
        '`let x = 1; label: x`',
        '`let x = 1; obj: {a: 1}`',
        '`let x = 1; label: x`',
        '`let x = 1; label: x`',
        '`let x = 1; label: x`',
        '`{a: 1, b: 2}`',
        '`a, b`',
        '`/[;})]/.test(value)`',
        '`a / b`',
        '`"a\\\nb"`',
        '`{a: 1}`',
        '`let x = 1; label: x`'
      ]);
      expect(diagnostics.some(item => item.code === 'parse/parser')).toBe(false);
      expect(engine.getDocumentSymbols(doc.uri).some(symbol => symbol.name === '.after')).toBe(true);
    });

    it('keeps an unfinished backtick separate from the next declaration', () => {
      const engine = createEngine();
      const input = [
        '.legacy {',
        '  first: `bad;',
        '  second: `good`;',
        '  color: red;',
        '}',
        '.after { color: red; }'
      ].join('\n');
      const doc = createDocument('less', input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri);
      const backticks = diagnostics.filter(
        item => item.code === 'parse/unsupported-inline-javascript'
      );

      expect(backticks.map(diagnostic => input.slice(
        doc.offsetAt(diagnostic.range.start),
        doc.offsetAt(diagnostic.range.end)
      ))).toEqual(['`bad', '`good`']);
      expect(diagnostics.some(item => item.code === 'parse/parser')).toBe(false);
      expect(engine.getDocumentSymbols(doc.uri).some(symbol => symbol.name === '.after')).toBe(true);
    });

    it('keeps unfinished backticks separate across Less declaration heads', () => {
      const engine = createEngine();
      const input = [
        '@first: `bad;',
        '@second: /* comment */ `also bad;',
        '@{third}: `dynamic bad;',
        '@map: {',
        '  first: `map bad;',
        '  <: `punctuation bad;',
        '};',
        '.legacy {',
        '  first: `nested bad;',
        '  1: `numeric bad;',
        '  \\63 olor: `escaped bad;',
        '  foo-@{third}: `interpolated bad;',
        '}',
        '.after { color: red; }'
      ].join('\n');
      const doc = createDocument('less', input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri);
      const backticks = diagnostics.filter(
        item => item.code === 'parse/unsupported-inline-javascript'
      );

      expect(backticks.map(diagnostic => input.slice(
        doc.offsetAt(diagnostic.range.start),
        doc.offsetAt(diagnostic.range.end)
      ))).toEqual([
        '`bad',
        '`also bad',
        '`dynamic bad',
        '`map bad',
        '`punctuation bad',
        '`nested bad',
        '`numeric bad',
        '`escaped bad',
        '`interpolated bad'
      ]);
      expect(diagnostics.some(item => item.code === 'parse/parser')).toBe(false);
      expect(engine.getDocumentSymbols(doc.uri).some(symbol => symbol.name === '.after')).toBe(true);
    });

    it('keeps an escaped unfinished line separate from a later backtick', () => {
      const engine = createEngine();
      const input = [
        '.legacy {',
        '  escaped: `slash\\',
        '  ;',
        '  next: `next;',
        '}',
        '.after { color: red; }'
      ].join('\n');
      const doc = createDocument('less', input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri);
      const backticks = diagnostics.filter(
        item => item.code === 'parse/unsupported-inline-javascript'
      );

      expect(backticks.map(diagnostic => input.slice(
        doc.offsetAt(diagnostic.range.start),
        doc.offsetAt(diagnostic.range.end)
      ))).toEqual(['`slash\\', '`next']);
      expect(diagnostics.some(item => item.code === 'parse/parser')).toBe(false);
      expect(engine.getDocumentSymbols(doc.uri).some(symbol => symbol.name === '.after')).toBe(true);
    });

    it('uses the full saved span for unsupported SCSS @forward diagnostics', () => {
      const engine = createEngine();
      const input = '@forward "foo" as bar-*;';
      const doc = createDocument('scss', input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri);

      /*
       * `@forward … as <prefix>-*` PARSES (a converted file still yields a tree);
       * it is the evaluation that will never be supported. So this is an
       * unsupported-form diagnostic over the whole at-rule, not a parse error.
       */
      const diag = diagnostics.find(d =>
        d.code === 'unsupported/sass-form'
        && d.message.includes('@forward with "as <prefix>-*" prefixing is not supported')
      );

      expect(diag).toBeDefined();
      expect(diag?.range.start.line).toBe(0);
      expect(diag?.range.start.character).toBe(0);

      const lastChar = doc.positionAt(input.length - 1);
      expect(diag?.range.end.line).toBe(lastChar.line);
      expect((diag?.range.end.character ?? -1)).toBeGreaterThanOrEqual(lastChar.character);
    });

    it('uses the full saved span for the SCSS @at-root diagnostic', () => {
      const engine = createEngine();
      const input = `@at-root (without: media) {
  .a { color: red; }
}`;
      const doc = createDocument('scss', input);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri);

      const diag = diagnostics.find(d => d.code === 'parse/at-root-placement');

      expect(diag).toBeDefined();
      expect(diag?.range.start.line).toBe(0);
      expect(diag?.range.start.character).toBe(0);

      const lastChar = doc.positionAt(input.length - 1);
      expect(diag?.range.end.line).toBe(lastChar.line);
      expect((diag?.range.end.character ?? -1)).toBeGreaterThanOrEqual(lastChar.character);
    });

    it('flags @forward show/hide, and leaves the SUPPORTED SCSS forms alone', () => {
      const unsupportedIn = (input: string) => {
        const engine = createEngine();
        const doc = createDocument('scss', input);
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        return engine.getDiagnostics(doc.uri).filter(d => d.code === 'unsupported/sass-form');
      };

      expect(unsupportedIn('@forward "foo" show $a, b;')[0]?.message)
        .toContain('@forward with "show"/"hide" lists is not supported');
      expect(unsupportedIn('@forward "foo" hide $a;')[0]?.message)
        .toContain('@forward with "show"/"hide" lists is not supported');

      /*
       * Supported forms must stay silent: a bare/configured `@forward`, and the
       * `@at-root` forms that carry no prelude filter.
       */
      expect(unsupportedIn('@forward "foo";')).toHaveLength(0);
      expect(unsupportedIn('@forward "foo" with ($a: 1);')).toHaveLength(0);
      expect(unsupportedIn('@at-root { .a { color: red; } }')).toHaveLength(0);
      expect(unsupportedIn('@at-root .b { color: red; }')).toHaveLength(0);
    });

    it('reports the single earliest parser error (1-error-stop contract)', () => {
      /*
       * The functional parsers implement a deliberate "one error and stop" contract:
       * every diagnostic source is collected, then collapsed to the EARLIEST by
       * position. So even input with several structurally-invalid spots yields
       * exactly one parser diagnostic, anchored at the first failure — not a
       * recovery cascade. These inputs each have two bad `)` value tokens; only the
       * first failure is reported (the CSS grammar rejects the whole declaration a
       * little earlier than the Less/SCSS value grammars, hence a distinct anchor).
       */
      const cases: Array<{ languageId: 'css' | 'less' | 'scss'; input: string; start: { line: number; character: number } }> = [
        { languageId: 'css', input: 'a { color: ) ; background: ) ; }', start: { line: 0, character: 4 } },
        { languageId: 'less', input: 'a { color: ) ; background: ) ; }', start: { line: 0, character: 11 } },
        { languageId: 'scss', input: 'a { color: ) ; background: ) ; }', start: { line: 0, character: 11 } }
      ];
      for (const { languageId, input, start } of cases) {
        const engine = createEngine();
        const doc = createDocument(languageId, input);
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diagnostics = engine.getDiagnostics(doc.uri);
        const parserDiags = diagnostics.filter(d => d.code === 'parse/parser');

        // Exactly one parser error (1-error-stop), no recovery cascade.
        expect(parserDiags).toHaveLength(1);
        expect(diagnostics).toHaveLength(1);
        const diag = parserDiags[0]!;
        expect(diag.source).toBe('jess');

        // Anchored at the earliest failure position (the first bad `)`).
        expect(diag.range.start).toEqual(start);

        // Well-formed, non-degenerate range.
        expect(diag.range.end.line).toBeGreaterThanOrEqual(diag.range.start.line);
        const doc2 = createDocument(languageId, input);
        expect(doc2.offsetAt(diag.range.end)).toBeGreaterThanOrEqual(doc2.offsetAt(diag.range.start));
      }
    });

    it('reports one earliest diagnostic on very broken input (1-error-stop, css/less/scss)', () => {
      /*
       * An unterminated block/comment: the parser stops at the first failure
       * (the point it needed a closing `}`) rather than emitting a cascade. This
       * asserts the single-error contract precisely, including the anchor position.
       */
      const input = 'a { /*';
      for (const languageId of ['css', 'less', 'scss'] as const) {
        const engine = createEngine();
        const doc = createDocument(languageId, input);
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diagnostics = engine.getDiagnostics(doc.uri);

        // Exactly one diagnostic — the earliest error, not a recovery cascade.
        expect(diagnostics).toHaveLength(1);
        const diag = diagnostics[0]!;
        expect(diag.code).toBe('parse/parser');
        expect(diag.source).toBe('jess');

        // Anchored just after the opening `a { ` where the closer was expected.
        expect(diag.range.start).toEqual({ line: 0, character: 4 });
      }
    });

    it('returns no diagnostics for valid input (css/less/scss)', () => {
      const input = '@breakpoint: 1024px;\n@media (min-width: @breakpoint) { .a { display: block; } }';
      for (const languageId of ['less'] as const) {
        const engine = createEngine();
        const doc = createDocument(languageId, input);
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diagnostics = engine.getDiagnostics(doc.uri);
        expect(diagnostics).toEqual([]);
      }

      const cssOk = 'a { display: block; }';
      for (const languageId of ['css', 'scss'] as const) {
        const engine = createEngine();
        const doc = createDocument(languageId, cssOk);
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diagnostics = engine.getDiagnostics(doc.uri);
        expect(diagnostics).toEqual([]);
      }
    });

    it('does not report evaluator-dependent missing symbols from CST facts', () => {
      const engine = createEngine();
      const docs = [
        createDocument('less', 'a { color: @missing; }'),
        createDocument('scss', '@use "sass:math";\na { color: $missing; }'),
        createDocument('less', '.a { .missing(); }'),
        createDocument('scss', '.a { @include missing(); }'),
        createDocument('jess', '.a { $ > missing(); }')
      ];

      for (const doc of docs) {
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diagnostics = engine.getDiagnostics(doc.uri);
        expect(diagnostics.some(diagnostic =>
          diagnostic.code === 'var/undefined' || diagnostic.code === 'mixin/undefined'
        )).toBe(false);
      }
    });
  });

  describe('lint rules (MS css-languageservice parity)', () => {
    const codesOf = (engine: ReturnType<typeof createEngine>, uri: string): string[] =>
      engine.getDiagnostics(uri).map(d => String(d.code));

    /*
     * Build a `configure()` severity payload with a computed key, so the
     * slash-bearing lint codes are not written as object-literal property names.
     */
    const sevCfg = (code: string, severity: string): unknown =>
      ({ diagnostics: { severity: { [code]: severity } } });

    describe('emptyRules (lint/empty-rules)', () => {
      it('fires on an empty ruleset', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a {}');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diag = engine.getDiagnostics(doc.uri).find(d => d.code === 'lint/empty-rules');
        expect(diag).toBeDefined();
        expect(diag?.severity).toBe(2); // Warning
      });

      it('fires on a whitespace-only body and a nested empty ruleset', () => {
        const engine = createEngine();
        const doc = createDocument('scss', '.a {   \n  .b {}\n}');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

        // `.a` is NOT empty (contains `.b`); only `.b` is flagged.
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/empty-rules');
        expect(diags).toHaveLength(1);
      });

      it('keeps empty mixin bodies quiet by default', () => {
        const engine = createEngine();
        const doc = createDocument('scss', '@mixin box() { }\n.a { }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/empty-rules');
        expect(diags).toHaveLength(1);
        expect(diags[0]?.message).toBe('Do not use empty rulesets');
      });

      it('does not fire on a non-empty ruleset', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { color: red; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/empty-rules');
      });

      it('respects configure() disable', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/empty-rules', 'ignore'));
        const doc = createDocument('css', '.a {}');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/empty-rules');
      });
    });

    describe('unknownProperties (lint/unknown-property)', () => {
      it('fires on an unknown property name', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { colr: red; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diag = engine.getDiagnostics(doc.uri).find(d => d.code === 'lint/unknown-property');
        expect(diag).toBeDefined();
        expect(diag?.severity).toBe(2); // Warning
        // Range covers just the property name.
        const slice = doc.getText().slice(doc.offsetAt(diag!.range.start), doc.offsetAt(diag!.range.end));
        expect(slice).toBe('colr');
      });

      it('does not fire on a known property, custom prop, or vendor prefix', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { color: red; --my-var: 1; -webkit-mask: none; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/unknown-property');
      });

      it('does not fire on SCSS/Less variable declarations or interpolated names', () => {
        const scss = createEngine();
        const sdoc = createDocument('scss', '$brand: red;\n.a { #{$prop}: red; }');
        scss.open(sdoc.uri, sdoc.languageId, sdoc.version, sdoc.getText());
        expect(codesOf(scss, sdoc.uri)).not.toContain('lint/unknown-property');
      });

      it('respects configure() disable', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/unknown-property', 'ignore'));
        const doc = createDocument('css', '.a { colr: red; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/unknown-property');
      });

      it('accepts VSCode-style validProperties in diagnostics config', () => {
        const engine = createEngine();
        engine.configure({
          diagnostics: {
            validProperties: ['project-tone']
          }
        });
        const doc = createDocument('css', '.a { project-tone: brand; colr: red; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/unknown-property');

        expect(diags.map(d => d.message)).toEqual(['Unknown property: \'colr\'']);
      });

      it('accepts lint rule names as severity aliases', () => {
        const disabled = createEngine();
        disabled.configure(sevCfg(LINT_RULE_NAMES.unknownProperties, 'ignore'));
        const disabledDoc = createDocument('css', '.a { colr: red; }');
        disabled.open(disabledDoc.uri, disabledDoc.languageId, disabledDoc.version, disabledDoc.getText());
        expect(codesOf(disabled, disabledDoc.uri)).not.toContain('lint/unknown-property');

        const escalated = createEngine();
        escalated.configure(sevCfg(LINT_RULE_NAMES.unknownProperties, 'error'));
        const escalatedDoc = createDocument('css', '.a { colr: red; }');
        escalated.open(escalatedDoc.uri, escalatedDoc.languageId, escalatedDoc.version, escalatedDoc.getText());
        const diagnostic = escalated.getDiagnostics(escalatedDoc.uri).find(d => d.code === 'lint/unknown-property');
        expect(diagnostic?.severity).toBe(1);
      });
    });

    describe('deprecatedProperties (lint/property-no-deprecated)', () => {
      it('fires on a deprecated CSS property from web custom data', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { clip: auto; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diag = engine.getDiagnostics(doc.uri).find(d => d.code === 'lint/property-no-deprecated');

        expect(diag).toBeDefined();
        expect(diag?.severity).toBe(2); // Warning
        const slice = doc.getText().slice(doc.offsetAt(diag!.range.start), doc.offsetAt(diag!.range.end));
        expect(slice).toBe('clip');
      });

      it('does not fire in dialect files before CSS property facts exist', () => {
        const engine = createEngine();
        const doc = createDocument('less', '.a { clip: auto; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

        expect(codesOf(engine, doc.uri)).not.toContain('lint/property-no-deprecated');
      });

      it('respects configure() disable', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/property-no-deprecated', 'ignore'));
        const doc = createDocument('css', '.a { clip: auto; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

        expect(codesOf(engine, doc.uri)).not.toContain('lint/property-no-deprecated');
      });
    });

    describe('unknownPropertyValues (lint/unknown-property-value)', () => {
      it('fires on a definite unknown CSS property value', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { display: block, flxe; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diag = engine.getDiagnostics(doc.uri).find(d => d.code === 'lint/unknown-property-value');

        expect(diag).toBeDefined();
        expect(diag?.severity).toBe(2); // Warning
        const slice = doc.getText().slice(doc.offsetAt(diag!.range.start), doc.offsetAt(diag!.range.end));
        expect(slice).toBe('flxe');
      });

      it('uses web custom data restrictions for simple static CSS values', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { color: grue; width: wide; opacity: 2; width: 12px; color: red; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/unknown-property-value');

        expect(diags).toHaveLength(3);
        expect(diags.map(diag => doc.getText().slice(doc.offsetAt(diag.range.start), doc.offsetAt(diag.range.end)))).toEqual([
          'grue',
          'wide',
          '2'
        ]);
      });

      it('does not fire on dynamic values or dialect files before value facts exist', () => {
        const css = createEngine();
        const cssDoc = createDocument('css', '.a { display: var(--kind); color: rgb(var(--rgb)); }');
        css.open(cssDoc.uri, cssDoc.languageId, cssDoc.version, cssDoc.getText());
        expect(codesOf(css, cssDoc.uri)).not.toContain('lint/unknown-property-value');

        const less = createEngine();
        const lessDoc = createDocument('less', '.a { display: flxe; }');
        less.open(lessDoc.uri, lessDoc.languageId, lessDoc.version, lessDoc.getText());
        expect(codesOf(less, lessDoc.uri)).not.toContain('lint/unknown-property-value');
      });

      it('respects configure() disable', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/unknown-property-value', 'ignore'));
        const doc = createDocument('css', '.a { display: flxe; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/unknown-property-value');
      });
    });

    describe('unknownAtRules (lint/unknown-at-rule)', () => {
      it('fires on an unknown at-rule', () => {
        const engine = createEngine();
        const doc = createDocument('css', '@foobar x { }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diag = engine.getDiagnostics(doc.uri).find(d => d.code === 'lint/unknown-at-rule');
        expect(diag).toBeDefined();
        expect(diag?.severity).toBe(2); // Warning
      });

      it('does not fire on known CSS at-rules', () => {
        const engine = createEngine();
        const doc = createDocument('css', '@media screen { .a { color: red; } }\n@font-face { font-family: x; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/unknown-at-rule');
      });

      it('does not false-flag SCSS dialect at-rules', () => {
        const engine = createEngine();
        const doc = createDocument('scss', '@mixin foo { color: red; }\n@include foo;\n@if true { .a { color: red; } }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/unknown-at-rule');
      });

      it('respects configure() disable', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/unknown-at-rule', 'ignore'));
        const doc = createDocument('css', '@foobar x { }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/unknown-at-rule');
      });
    });

    describe('fontFaceMissingRequiredProperties (lint/font-face-missing-required-properties)', () => {
      it('fires on a CSS @font-face block missing required descriptors', () => {
        const engine = createEngine();
        const doc = createDocument('css', '@font-face { font-family: Inter; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diag = engine.getDiagnostics(doc.uri).find(d => d.code === 'lint/font-face-missing-required-properties');

        expect(diag).toBeDefined();
        expect(diag?.severity).toBe(2); // Warning
        const slice = doc.getText().slice(doc.offsetAt(diag!.range.start), doc.offsetAt(diag!.range.end));
        expect(slice).toBe('@font-face');
      });

      it('does not fire on complete CSS @font-face blocks or dialect files before semantic facts exist', () => {
        const css = createEngine();
        const cssDoc = createDocument('css', '@font-face { font-family: Inter; src: url(inter.woff2); }');
        css.open(cssDoc.uri, cssDoc.languageId, cssDoc.version, cssDoc.getText());
        expect(codesOf(css, cssDoc.uri)).not.toContain('lint/font-face-missing-required-properties');

        const scss = createEngine();
        const scssDoc = createDocument('scss', '@font-face { font-family: Inter; }');
        scss.open(scssDoc.uri, scssDoc.languageId, scssDoc.version, scssDoc.getText());
        expect(codesOf(scss, scssDoc.uri)).not.toContain('lint/font-face-missing-required-properties');
      });

      it('respects configure() disable', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/font-face-missing-required-properties', 'ignore'));
        const doc = createDocument('css', '@font-face { font-family: Inter; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/font-face-missing-required-properties');
      });
    });

    describe('propertyIgnoredDueToDisplay (lint/property-ignored-due-to-display)', () => {
      it('fires on CSS properties that display mode ignores', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { display: block; vertical-align: middle; }\n.b { display: inline-block; float: left; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/property-ignored-due-to-display');

        expect(diags).toHaveLength(2);
        expect(diags.map(d => d.severity)).toEqual([2, 2]); // Warning
        const slices = diags.map(d => doc.getText().slice(doc.offsetAt(d.range.start), doc.offsetAt(d.range.end)));
        expect(slices).toEqual(['vertical-align: middle', 'float: left']);
      });

      it('does not fire in dialect files before value facts exist', () => {
        const engine = createEngine();
        const doc = createDocument('less', '.a { display: block; vertical-align: middle; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/property-ignored-due-to-display');
      });

      it('respects configure() disable', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/property-ignored-due-to-display', 'ignore'));
        const doc = createDocument('css', '.a { display: block; vertical-align: middle; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/property-ignored-due-to-display');
      });
    });

    describe('vendorPrefix (lint/vendor-prefix)', () => {
      it('fires on CSS vendor-prefixed declarations missing the standard property', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { -webkit-transform: rotate(0); }\n.b { -webkit-transform: rotate(0); transform: rotate(0); }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/vendor-prefix');

        expect(diags).toHaveLength(1);
        expect(diags[0]?.severity).toBe(2); // Warning
        expect(doc.getText().slice(doc.offsetAt(diags[0]!.range.start), doc.offsetAt(diags[0]!.range.end))).toBe('-webkit-transform');
      });

      it('fires on CSS vendor-prefixed keyframes missing the standard at-rule', () => {
        const engine = createEngine();
        const doc = createDocument('css', '@-webkit-keyframes spin { from { opacity: 0; } }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/vendor-prefix');

        expect(diags).toHaveLength(1);
        expect(diags[0]?.severity).toBe(2); // Warning
        expect(doc.getText().slice(doc.offsetAt(diags[0]!.range.start), doc.offsetAt(diags[0]!.range.end))).toBe(
          '@-webkit-keyframes'
        );
      });

      it('does not fire in dialect files before property facts exist', () => {
        const engine = createEngine();
        const doc = createDocument('scss', '.a { -webkit-transform: rotate(0); }\n@-webkit-keyframes spin { from { opacity: 0; } }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/vendor-prefix');
      });

      it('respects configure() disable', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/vendor-prefix', 'ignore'));
        const doc = createDocument('css', '.a { -webkit-transform: rotate(0); }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/vendor-prefix');
      });
    });

    describe('vendor-prefix Stylelint policy', () => {
      it('stays quiet by default and fires when configured', () => {
        const source = [
          '.a { -webkit-transform: rotate(0); transform: rotate(0); }',
          '@keyframes spin { from { opacity: 0; } }',
          '@-webkit-keyframes spin { from { opacity: 0; } }'
        ].join('\n');
        const defaults = createEngine();
        const defaultDoc = createDocument('css', source);
        defaults.open(defaultDoc.uri, defaultDoc.languageId, defaultDoc.version, defaultDoc.getText());

        expect(codesOf(defaults, defaultDoc.uri)).not.toContain('lint/property-no-vendor-prefix');
        expect(codesOf(defaults, defaultDoc.uri)).not.toContain('lint/at-rule-no-vendor-prefix');

        const configured = createEngine();
        configured.configure({
          diagnostics: {
            severity: {
              ['lint/property-no-vendor-prefix']: 'warning',
              ['lint/at-rule-no-vendor-prefix']: 'warning'
            }
          }
        });
        const configuredDoc = createDocument('css', source);
        configured.open(configuredDoc.uri, configuredDoc.languageId, configuredDoc.version, configuredDoc.getText());
        const codes = codesOf(configured, configuredDoc.uri);

        expect(codes).toContain('lint/property-no-vendor-prefix');
        expect(codes).toContain('lint/at-rule-no-vendor-prefix');
      });
    });

    describe('unknownVendorSpecificProperties (lint/unknown-vendor-specific-property)', () => {
      it('stays quiet by default because VSCode marks unknownVendorSpecificProperties opt-in', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { -webkit-made-up: x; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/unknown-vendor-specific-property');
      });

      it('fires when configured as a warning', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/unknown-vendor-specific-property', 'warning'));
        const doc = createDocument('css', '.a { -webkit-made-up: x; -webkit-transform: rotate(0); }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/unknown-vendor-specific-property');

        expect(diags).toHaveLength(1);
        expect(diags[0]?.severity).toBe(2); // Warning
        expect(doc.getText().slice(doc.offsetAt(diags[0]!.range.start), doc.offsetAt(diags[0]!.range.end))).toBe('-webkit-made-up');
      });

      it('does not fire in dialect files before property facts exist', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/unknown-vendor-specific-property', 'warning'));
        const doc = createDocument('less', '.a { -webkit-made-up: x; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/unknown-vendor-specific-property');
      });
    });

    describe('compatibleVendorPrefixes (lint/compatible-vendor-prefixes)', () => {
      it('stays quiet by default because VSCode marks compatibleVendorPrefixes opt-in', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { -webkit-user-select: none; user-select: none; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/compatible-vendor-prefixes');
      });

      it('fires when configured as a warning', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/compatible-vendor-prefixes', 'warning'));
        const doc = createDocument('css', '.a { -webkit-user-select: none; user-select: none; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/compatible-vendor-prefixes');

        expect(diags).toHaveLength(1);
        expect(diags[0]?.severity).toBe(2); // Warning
        expect(doc.getText().slice(doc.offsetAt(diags[0]!.range.start), doc.offsetAt(diags[0]!.range.end))).toBe('-webkit-user-select');
      });

      it('fires on keyframes when configured as a warning', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/compatible-vendor-prefixes', 'warning'));
        const doc = createDocument('css', '@keyframes spin { from { opacity: 0; } }\n@-webkit-keyframes spin { from { opacity: 0; } }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/compatible-vendor-prefixes');

        expect(diags).toHaveLength(1);
        expect(diags[0]?.severity).toBe(2); // Warning
        expect(doc.getText().slice(doc.offsetAt(diags[0]!.range.start), doc.offsetAt(diags[0]!.range.end))).toBe(
          '@-webkit-keyframes'
        );
      });

      it('does not fire in dialect files before property facts exist', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/compatible-vendor-prefixes', 'warning'));
        const doc = createDocument('scss', '.a { -webkit-user-select: none; user-select: none; }\n@keyframes spin { from { opacity: 0; } }\n@-webkit-keyframes spin { from { opacity: 0; } }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/compatible-vendor-prefixes');
      });
    });

    describe('importStatement (lint/import-statement)', () => {
      it('stays quiet by default because VSCode marks importStatement opt-in', () => {
        const engine = createEngine();
        const doc = createDocument('css', '@import url("a.css");');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/import-statement');
      });

      it('fires when configured as a warning', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/import-statement', 'warning'));
        const doc = createDocument('css', '@import url("a.css");');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/import-statement');

        expect(diags).toHaveLength(1);
        expect(diags[0]?.severity).toBe(2); // Warning
        expect(doc.getText().slice(doc.offsetAt(diags[0]!.range.start), doc.offsetAt(diags[0]!.range.end))).toBe(
          '@import url("a.css");'
        );
      });

      it('does not fire in dialect files before import graph facts exist', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/import-statement', 'warning'));
        const doc = createDocument('less', '@import "theme.less";');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/import-statement');
      });
    });

    describe('boxModel (lint/box-model)', () => {
      it('stays quiet by default because VSCode marks boxModel opt-in', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { width: 100px; padding-left: 1px; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/box-model');
      });

      it('fires when configured as a warning', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/box-model', 'warning'));
        const doc = createDocument('css', '.a { width: 100px; padding-left: 1px; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/box-model');

        expect(diags).toHaveLength(2);
        expect(diags.map(d => d.severity)).toEqual([2, 2]); // Warning
        const slices = diags.map(d => doc.getText().slice(doc.offsetAt(d.range.start), doc.offsetAt(d.range.end)));
        expect(slices).toEqual(['width: 100px', 'padding-left: 1px']);
      });

      it('does not fire in dialect files before value facts exist', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/box-model', 'warning'));
        const doc = createDocument('scss', '.a { width: 100px; padding-left: 1px; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/box-model');
      });
    });

    describe('float (lint/float)', () => {
      it('stays quiet by default because VSCode marks float opt-in', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { float: left; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/float');
      });

      it('fires when configured as a warning', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/float', 'warning'));
        const doc = createDocument('css', '.a { float: left; }\n.b { float: none; }\n.c { float: var(--side); }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/float');

        expect(diags).toHaveLength(1);
        expect(diags[0]?.severity).toBe(2); // Warning
        expect(doc.getText().slice(doc.offsetAt(diags[0]!.range.start), doc.offsetAt(diags[0]!.range.end))).toBe('float: left');
      });

      it('does not fire in dialect files before value facts exist', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/float', 'warning'));
        const doc = createDocument('less', '.a { float: left; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/float');
      });
    });

    describe('selector style policy', () => {
      it('keeps ID selector diagnostics opt-in', () => {
        const engine = createEngine();
        const doc = createDocument('css', '#app { color: red; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/selector-max-id');
      });

      it('fires on ID selectors when configured as a warning', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/selector-max-id', 'warning'));
        const doc = createDocument('css', '#app, :not(#nested) { color: red; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/selector-max-id');

        expect(diags).toHaveLength(2);
        expect(diags[0]?.severity).toBe(2); // Warning
        expect(diags.map(diag => doc.getText().slice(doc.offsetAt(diag.range.start), doc.offsetAt(diag.range.end)))).toEqual([
          '#app',
          '#nested'
        ]);
      });

      it('keeps universal selector diagnostics opt-in', () => {
        const engine = createEngine();
        const doc = createDocument('css', '* { color: red; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/selector-max-universal');
      });

      it('fires on universal selectors when configured as a warning', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/selector-max-universal', 'warning'));
        const doc = createDocument('css', '* > .item { color: red; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/selector-max-universal');

        expect(diags).toHaveLength(1);
        expect(diags[0]?.severity).toBe(2); // Warning
        expect(doc.getText().slice(doc.offsetAt(diags[0]!.range.start), doc.offsetAt(diags[0]!.range.end))).toBe('*');
      });

      it('keeps selector specificity diagnostics opt-in and filters by configured max', () => {
        const source = [
          '#app .card[data-x]:hover > button { color: red; }',
          ':is(.card, #hero) .item { color: green; }',
          '.card { color: blue; }'
        ].join('\n');
        const defaults = createEngine();
        const defaultDoc = createDocument('css', source);
        defaults.open(defaultDoc.uri, defaultDoc.languageId, defaultDoc.version, defaultDoc.getText());
        expect(codesOf(defaults, defaultDoc.uri)).not.toContain('lint/selector-max-specificity');

        const severityOnly = createEngine();
        severityOnly.configure(sevCfg('lint/selector-max-specificity', 'warning'));
        const severityOnlyDoc = createDocument('css', source);
        severityOnly.open(severityOnlyDoc.uri, severityOnlyDoc.languageId, severityOnlyDoc.version, severityOnlyDoc.getText());
        expect(codesOf(severityOnly, severityOnlyDoc.uri)).not.toContain('lint/selector-max-specificity');

        const configured = createEngine();
        configured.configure({
          diagnostics: {
            severity: {
              ['lint/selector-max-specificity']: 'warning'
            },
            options: {
              ['lint/selector-max-specificity']: { max: '0,2,0' }
            }
          }
        });
        const configuredDoc = createDocument('css', source);
        configured.open(configuredDoc.uri, configuredDoc.languageId, configuredDoc.version, configuredDoc.getText());
        const diags = configured.getDiagnostics(configuredDoc.uri).filter(diagnostic =>
          diagnostic.code === 'lint/selector-max-specificity'
        );

        expect(diags.map(diagnostic => [
          diagnostic.severity,
          configuredDoc.getText().slice(configuredDoc.offsetAt(diagnostic.range.start), configuredDoc.offsetAt(diagnostic.range.end))
        ])).toEqual([
          [2, '#app .card[data-x]:hover > button'],
          [2, ':is(.card, #hero) .item']
        ]);
      });

      it('keeps descending specificity diagnostics opt-in and accepts the lint rule name alias', () => {
        const source = '.a .b { color: red; }\n.b { color: blue; }';
        const defaults = createEngine();
        const defaultDoc = createDocument('css', source);
        defaults.open(defaultDoc.uri, defaultDoc.languageId, defaultDoc.version, defaultDoc.getText());

        expect(codesOf(defaults, defaultDoc.uri)).not.toContain('lint/no-descending-specificity');

        const configured = createEngine();
        configured.configure(sevCfg(LINT_RULE_NAMES.noDescendingSpecificity, 'warning'));
        const configuredDoc = createDocument('css', source);
        configured.open(configuredDoc.uri, configuredDoc.languageId, configuredDoc.version, configuredDoc.getText());
        const diagnostic = configured.getDiagnostics(configuredDoc.uri).find(d =>
          d.code === 'lint/no-descending-specificity'
        );

        expect(diagnostic?.severity).toBe(2);
        expect(diagnostic?.message).toBe('Expected selector ".b" to come before selector ".a .b", at line 1');
      });

      it('keeps vendor-prefixed selector, media feature, and value diagnostics opt-in', () => {
        const source = [
          '.a::-webkit-scrollbar { color: red; }',
          '@media (-webkit-device-pixel-ratio: 2) { .a { color: red; } }',
          '.b { display: -webkit-flex; }'
        ].join('\n');
        const defaults = createEngine();
        const defaultDoc = createDocument('css', source);
        defaults.open(defaultDoc.uri, defaultDoc.languageId, defaultDoc.version, defaultDoc.getText());

        expect(codesOf(defaults, defaultDoc.uri)).not.toContain('lint/selector-no-vendor-prefix');
        expect(codesOf(defaults, defaultDoc.uri)).not.toContain('lint/media-feature-name-no-vendor-prefix');
        expect(codesOf(defaults, defaultDoc.uri)).not.toContain('lint/value-no-vendor-prefix');

        const configured = createEngine();
        configured.configure({
          diagnostics: {
            severity: {
              ['lint/selector-no-vendor-prefix']: 'warning',
              ['lint/media-feature-name-no-vendor-prefix']: 'warning',
              ['lint/value-no-vendor-prefix']: 'warning'
            }
          }
        });
        const configuredDoc = createDocument('css', source);
        configured.open(configuredDoc.uri, configuredDoc.languageId, configuredDoc.version, configuredDoc.getText());
        const codes = codesOf(configured, configuredDoc.uri);

        expect(codes).toContain('lint/selector-no-vendor-prefix');
        expect(codes).toContain('lint/media-feature-name-no-vendor-prefix');
        expect(codes).toContain('lint/value-no-vendor-prefix');
      });

      it('keeps IE hack diagnostics opt-in and accepts the lint rule name alias', () => {
        const defaults = createEngine();
        const defaultDoc = createDocument('css', '.a { _color: red; }');
        defaults.open(defaultDoc.uri, defaultDoc.languageId, defaultDoc.version, defaultDoc.getText());

        expect(codesOf(defaults, defaultDoc.uri)).not.toContain('lint/ie-hack');
        expect(codesOf(defaults, defaultDoc.uri)).not.toContain('lint/unknown-property');

        const configured = createEngine();
        configured.configure(sevCfg(LINT_RULE_NAMES.ieHack, 'warning'));
        const configuredDoc = createDocument('css', '.a { _color: red; }');
        configured.open(configuredDoc.uri, configuredDoc.languageId, configuredDoc.version, configuredDoc.getText());
        const diagnostic = configured.getDiagnostics(configuredDoc.uri).find(d => d.code === 'lint/ie-hack');

        expect(diagnostic?.severity).toBe(2);
        expect(diagnostic?.message).toBe('IE hack property: \'_color\'');
      });

      it('keeps naming pattern diagnostics opt-in and filters by configured pattern', () => {
        const source = [
          '@property --BadToken { syntax: "<color>"; inherits: false; initial-value: red; }',
          '@property --good-token { syntax: "<color>"; inherits: false; initial-value: red; }',
          '.BadClass, .good-class { --BadLocal: red; --good-local: blue; }',
          '@keyframes BadSpin { from { opacity: 0; } }',
          '@keyframes good-spin { to { opacity: 1; } }'
        ].join('\n');
        const defaults = createEngine();
        const defaultDoc = createDocument('css', source);
        defaults.open(defaultDoc.uri, defaultDoc.languageId, defaultDoc.version, defaultDoc.getText());

        expect(codesOf(defaults, defaultDoc.uri)).not.toContain('lint/selector-class-pattern');
        expect(codesOf(defaults, defaultDoc.uri)).not.toContain('lint/custom-property-pattern');
        expect(codesOf(defaults, defaultDoc.uri)).not.toContain('lint/keyframes-name-pattern');

        const severityOnly = createEngine();
        severityOnly.configure(sevCfg('lint/selector-class-pattern', 'warning'));
        const severityOnlyDoc = createDocument('css', source);
        severityOnly.open(severityOnlyDoc.uri, severityOnlyDoc.languageId, severityOnlyDoc.version, severityOnlyDoc.getText());
        expect(codesOf(severityOnly, severityOnlyDoc.uri)).not.toContain('lint/selector-class-pattern');

        const configured = createEngine();
        configured.configure({
          diagnostics: {
            severity: {
              ['lint/selector-class-pattern']: 'warning',
              ['lint/custom-property-pattern']: 'warning',
              ['lint/keyframes-name-pattern']: 'warning'
            },
            options: {
              ['lint/selector-class-pattern']: { pattern: '^[a-z][a-z0-9-]*$' },
              ['lint/custom-property-pattern']: { pattern: '^--[a-z][a-z0-9-]*$' },
              ['lint/keyframes-name-pattern']: { pattern: '^[a-z][a-z0-9-]*$' }
            }
          }
        });
        const configuredDoc = createDocument('css', source);
        configured.open(configuredDoc.uri, configuredDoc.languageId, configuredDoc.version, configuredDoc.getText());
        const diags = configured.getDiagnostics(configuredDoc.uri).filter(diagnostic =>
          diagnostic.code === 'lint/selector-class-pattern'
          || diagnostic.code === 'lint/custom-property-pattern'
          || diagnostic.code === 'lint/keyframes-name-pattern'
        );

        expect(diags.map(diagnostic => [
          diagnostic.code,
          configuredDoc.getText().slice(configuredDoc.offsetAt(diagnostic.range.start), configuredDoc.offsetAt(diagnostic.range.end))
        ])).toEqual([
          ['lint/custom-property-pattern', '--BadToken'],
          ['lint/selector-class-pattern', '.BadClass'],
          ['lint/custom-property-pattern', '--BadLocal'],
          ['lint/keyframes-name-pattern', 'BadSpin']
        ]);
      });

      it('keeps notation diagnostics opt-in and filters by configured notation', () => {
        const source = [
          '.a { color: rgb(1, 2, 3); background: rgb(1 2 3 / .5); }',
          '.b { opacity: 50%; }',
          '.c { color: hsl(120 50% 50% / 25%); }',
          '.d { color: hsl(120deg 50% 50% / .25); }'
        ].join('\n');
        const defaults = createEngine();
        const defaultDoc = createDocument('css', source);
        defaults.open(defaultDoc.uri, defaultDoc.languageId, defaultDoc.version, defaultDoc.getText());

        expect(codesOf(defaults, defaultDoc.uri)).not.toContain('lint/color-function-notation');
        expect(codesOf(defaults, defaultDoc.uri)).not.toContain('lint/alpha-value-notation');
        expect(codesOf(defaults, defaultDoc.uri)).not.toContain('lint/hue-degree-notation');

        const severityOnly = createEngine();
        severityOnly.configure(sevCfg('lint/alpha-value-notation', 'warning'));
        const severityOnlyDoc = createDocument('css', source);
        severityOnly.open(severityOnlyDoc.uri, severityOnlyDoc.languageId, severityOnlyDoc.version, severityOnlyDoc.getText());
        expect(codesOf(severityOnly, severityOnlyDoc.uri)).not.toContain('lint/alpha-value-notation');

        const configured = createEngine();
        configured.configure({
          diagnostics: {
            severity: {
              ['lint/color-function-notation']: 'warning',
              ['lint/alpha-value-notation']: 'warning',
              ['lint/hue-degree-notation']: 'warning'
            },
            options: {
              ['lint/color-function-notation']: { notation: 'modern' },
              ['lint/alpha-value-notation']: { notation: 'percentage' },
              ['lint/hue-degree-notation']: { notation: 'angle' }
            }
          }
        });
        const configuredDoc = createDocument('css', source);
        configured.open(configuredDoc.uri, configuredDoc.languageId, configuredDoc.version, configuredDoc.getText());
        const diags = configured.getDiagnostics(configuredDoc.uri).filter(diagnostic =>
          diagnostic.code === 'lint/color-function-notation'
          || diagnostic.code === 'lint/alpha-value-notation'
          || diagnostic.code === 'lint/hue-degree-notation'
        );

        expect(diags.map(diagnostic => [
          diagnostic.code,
          configuredDoc.getText().slice(configuredDoc.offsetAt(diagnostic.range.start), configuredDoc.offsetAt(diagnostic.range.end))
        ])).toEqual([
          ['lint/color-function-notation', 'rgb('],
          ['lint/alpha-value-notation', '.5'],
          ['lint/hue-degree-notation', '120'],
          ['lint/alpha-value-notation', '.25']
        ]);
      });

      it('does not fire in dialect files before selector facts exist', () => {
        const engine = createEngine();
        engine.configure({
          diagnostics: {
            severity: {
              ['lint/selector-max-id']: 'warning',
              ['lint/selector-max-universal']: 'warning',
              ['lint/selector-max-specificity']: 'warning'
            },
            options: {
              ['lint/selector-max-specificity']: { max: '0,0,0' }
            }
          }
        });
        const doc = createDocument('scss', '#app, * { color: red; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const codes = codesOf(engine, doc.uri);

        expect(codes).not.toContain('lint/selector-max-id');
        expect(codes).not.toContain('lint/selector-max-universal');
        expect(codes).not.toContain('lint/selector-max-specificity');
      });
    });

    describe('unusedVariables (lint/no-unused-variable)', () => {
      it('stays quiet by default until project symbol facts exist', () => {
        const engine = createEngine();
        const doc = createDocument('scss', '$used: red; $unused: blue; .a { color: $used; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/no-unused-variable');
      });

      it('fires when configured as a warning', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/no-unused-variable', 'warning'));
        const doc = createDocument('scss', '$used: red; $unused: blue; .a { color: $used; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/no-unused-variable');

        expect(diags).toHaveLength(1);
        expect(diags[0]?.severity).toBe(2); // Warning
        expect(doc.getText().slice(doc.offsetAt(diags[0]!.range.start), doc.offsetAt(diags[0]!.range.end))).toBe('$unused');
      });
    });

    describe('unusedMixins (lint/no-unused-mixin)', () => {
      it('stays quiet by default until project callable facts exist', () => {
        const engine = createEngine();
        const doc = createDocument('scss', '@mixin used() { color: red; }\n@mixin unused() { color: blue; }\n.a { @include used(); }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/no-unused-mixin');
      });

      it('fires when configured as a warning', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/no-unused-mixin', 'warning'));
        const doc = createDocument('scss', '@mixin used() { color: red; }\n@mixin unused() { color: blue; }\n.a { @include used(); }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/no-unused-mixin');

        expect(diags).toHaveLength(1);
        expect(diags[0]?.severity).toBe(2); // Warning
        expect(doc.getText().slice(doc.offsetAt(diags[0]!.range.start), doc.offsetAt(diags[0]!.range.end))).toBe('unused');
      });
    });

    describe('unusedFunctions (lint/no-unused-function)', () => {
      it('stays quiet by default until project callable facts exist', () => {
        const engine = createEngine();
        const doc = createDocument('scss', '@function used() { @return 1; }\n@function unused() { @return 2; }\n.a { width: used(); }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/no-unused-function');
      });

      it('fires when configured as a warning', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/no-unused-function', 'warning'));
        const doc = createDocument('scss', '@function used() { @return 1; }\n@function unused() { @return 2; }\n.a { width: used(); }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/no-unused-function');

        expect(diags).toHaveLength(1);
        expect(diags[0]?.severity).toBe(2); // Warning
        expect(doc.getText().slice(doc.offsetAt(diags[0]!.range.start), doc.offsetAt(diags[0]!.range.end))).toBe('unused');
      });
    });

    describe('shadowedTokens (lint/no-shadowed-token)', () => {
      it('stays quiet by default until project symbol facts exist', () => {
        const engine = createEngine();
        const doc = createDocument('scss', '$tone: red; .theme { $tone: blue; color: $tone; } .root { color: $tone; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/no-shadowed-token');
      });

      it('fires when configured as a warning', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/no-shadowed-token', 'warning'));
        const doc = createDocument('scss', '$tone: red; .theme { $tone: blue; color: $tone; } .root { color: $tone; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/no-shadowed-token');

        expect(diags).toHaveLength(1);
        expect(diags[0]?.severity).toBe(2); // Warning
        expect(doc.getText().slice(doc.offsetAt(diags[0]!.range.start), doc.offsetAt(diags[0]!.range.end))).toBe('$tone');
      });
    });

    describe('recommended shared diagnostics', () => {
      it('surfaces stable diagnostics in the editor by default', () => {
        const engine = createEngine();
        const source = [
          '@property --gap { syntax: "<length>"; inherits: yes; initial-value: red; }',
          '@property --tone { syntax: "<color>"; }',
          '@font-face { font-family: Inter; src: url(inter.woff2); font-style: sideways; }',
          '@supports (future-prop: grid) and (color: maybe) { .supports { color: red; } }',
          '.a:nonsense { color: --brand; animation: missing 1s; grid-template-areas: "a" "a b"; }',
          '.a:nonsense { color: red; }'
        ].join('\n');
        const doc = createDocument('css', source);
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const codes = codesOf(engine, doc.uri);

        expect(codes).toContain('lint/at-rule-descriptor-value-no-unknown');
        expect(codes).toContain('lint/unknown-property');
        expect(codes).toContain('lint/unknown-property-value');
        expect(codes).toContain('lint/invalid-typed-custom-property-registration');
        expect(codes).toContain('lint/invalid-typed-custom-property-value');
        expect(codes).toContain('lint/custom-property-no-missing-var-function');
        expect(codes).toContain('lint/no-unknown-animations');
        expect(codes).toContain('lint/named-grid-areas-no-invalid');
        expect(codes).toContain('lint/selector-pseudo-class-no-unknown');
        expect(codes).toContain('lint/no-duplicate-selectors');
      });

      it('respects configure() disable for recommended shared diagnostics', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/no-unknown-animations', 'ignore'));
        const doc = createDocument('css', '.a { animation: missing 1s; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/no-unknown-animations');
      });

      it('surfaces duplicate module-load diagnostics by default and allows disable', () => {
        const source = '@use "theme";\n@use "theme";';
        const enabled = createEngine();
        const enabledDoc = createDocument('scss', source);
        enabled.open(enabledDoc.uri, enabledDoc.languageId, enabledDoc.version, enabledDoc.getText());
        expect(codesOf(enabled, enabledDoc.uri)).toContain('lint/no-duplicate-module-load');

        const disabled = createEngine();
        disabled.configure(sevCfg('lint/no-duplicate-module-load', 'ignore'));
        const disabledDoc = createDocument('scss', source);
        disabled.open(disabledDoc.uri, disabledDoc.languageId, disabledDoc.version, disabledDoc.getText());
        expect(codesOf(disabled, disabledDoc.uri)).not.toContain('lint/no-duplicate-module-load');
      });

      it('surfaces unbounded extend diagnostics by default and allows disable', () => {
        const source = '.a { @extend div; }';
        const enabled = createEngine();
        const enabledDoc = createDocument('scss', source);
        enabled.open(enabledDoc.uri, enabledDoc.languageId, enabledDoc.version, enabledDoc.getText());
        expect(codesOf(enabled, enabledDoc.uri)).toContain('lint/no-unbounded-extend');

        const disabled = createEngine();
        disabled.configure(sevCfg('lint/no-unbounded-extend', 'ignore'));
        const disabledDoc = createDocument('scss', source);
        disabled.open(disabledDoc.uri, disabledDoc.languageId, disabledDoc.version, disabledDoc.getText());
        expect(codesOf(disabled, disabledDoc.uri)).not.toContain('lint/no-unbounded-extend');
      });

      it('surfaces dead extend diagnostics by default and allows disable', () => {
        const source = '.hit {}\n.a { @extend .missing; }';
        const enabled = createEngine();
        const enabledDoc = createDocument('scss', source);
        enabled.open(enabledDoc.uri, enabledDoc.languageId, enabledDoc.version, enabledDoc.getText());
        expect(codesOf(enabled, enabledDoc.uri)).toContain('lint/no-dead-extend');

        const disabled = createEngine();
        disabled.configure(sevCfg('lint/no-dead-extend', 'ignore'));
        const disabledDoc = createDocument('scss', source);
        disabled.open(disabledDoc.uri, disabledDoc.languageId, disabledDoc.version, disabledDoc.getText());
        expect(codesOf(disabled, disabledDoc.uri)).not.toContain('lint/no-dead-extend');
      });

      it('surfaces suspicious map key access diagnostics by default and allows disable', () => {
        const source = '$tokens: (tone: blue);\n.a { color: map-get($tokens, 0); }';
        const enabled = createEngine();
        const enabledDoc = createDocument('scss', source);
        enabled.open(enabledDoc.uri, enabledDoc.languageId, enabledDoc.version, enabledDoc.getText());
        expect(codesOf(enabled, enabledDoc.uri)).toContain('lint/no-suspicious-map-key-access');

        const disabled = createEngine();
        disabled.configure(sevCfg('lint/no-suspicious-map-key-access', 'ignore'));
        const disabledDoc = createDocument('scss', source);
        disabled.open(disabledDoc.uri, disabledDoc.languageId, disabledDoc.version, disabledDoc.getText());
        expect(codesOf(disabled, disabledDoc.uri)).not.toContain('lint/no-suspicious-map-key-access');
      });

      it('surfaces impossible guard diagnostics by default and allows disable', () => {
        const source = '@if false { .a { color: red; } }';
        const enabled = createEngine();
        const enabledDoc = createDocument('scss', source);
        enabled.open(enabledDoc.uri, enabledDoc.languageId, enabledDoc.version, enabledDoc.getText());
        expect(codesOf(enabled, enabledDoc.uri)).toContain('lint/no-impossible-guard');

        const disabled = createEngine();
        disabled.configure(sevCfg('lint/no-impossible-guard', 'ignore'));
        const disabledDoc = createDocument('scss', source);
        disabled.open(disabledDoc.uri, disabledDoc.languageId, disabledDoc.version, disabledDoc.getText());
        expect(codesOf(disabled, disabledDoc.uri)).not.toContain('lint/no-impossible-guard');
      });
      it('surfaces unused Less default-branch diagnostics by default and allows disable', () => {
        const source = '.m(@x) when (default()) and not(default()) { color: red; }';
        const enabled = createEngine();
        const enabledDoc = createDocument('less', source);
        enabled.open(enabledDoc.uri, enabledDoc.languageId, enabledDoc.version, enabledDoc.getText());
        expect(codesOf(enabled, enabledDoc.uri)).toContain('lint/no-unused-default-branch');

        const disabled = createEngine();
        disabled.configure(sevCfg('lint/no-unused-default-branch', 'ignore'));
        const disabledDoc = createDocument('less', source);
        disabled.open(disabledDoc.uri, disabledDoc.languageId, disabledDoc.version, disabledDoc.getText());
        expect(codesOf(disabled, disabledDoc.uri)).not.toContain('lint/no-unused-default-branch');
      });
    });

    describe('duplicateProperties (lint/duplicate-property)', () => {
      it('fires when a property is declared twice in one block', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { color: red; color: blue; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diags = engine.getDiagnostics(doc.uri).filter(d => d.code === 'lint/duplicate-property');
        expect(diags).toHaveLength(1);
        expect(diags[0]?.severity).toBe(2); // Warning
      });

      it('does not fire when the same property appears in different blocks', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { color: red; }\n.b { color: blue; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/duplicate-property');
      });

      it('respects configure() disable', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/duplicate-property', 'ignore'));
        const doc = createDocument('css', '.a { color: red; color: blue; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/duplicate-property');
      });
    });

    describe('hexColorLength (lint/hex-color-length)', () => {
      it('fires on a hex color without 3/4/6/8 digits (as an error)', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { color: #12345; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diag = engine.getDiagnostics(doc.uri).find(d => d.code === 'lint/hex-color-length');
        expect(diag).toBeDefined();
        expect(diag?.severity).toBe(1); // Error
      });

      it('does not fire on valid 3/6-digit hex colors', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { color: #fff; background: #ff0000; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/hex-color-length');
      });

      it('does not fire on a hex-like sequence inside a string', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { content: "#ff"; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/hex-color-length');
      });

      it('respects configure() disable', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/hex-color-length', 'ignore'));
        const doc = createDocument('css', '.a { color: #12345; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/hex-color-length');
      });

      it('is configurable to a different severity', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/hex-color-length', 'warning'));
        const doc = createDocument('css', '.a { color: #12345; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diag = engine.getDiagnostics(doc.uri).find(d => d.code === 'lint/hex-color-length');
        expect(diag?.severity).toBe(2); // Warning
      });
    });

    describe('zeroUnits (lint/zero-units)', () => {
      it('fires on a zero value with a length unit (as a hint)', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { margin: 0px; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diag = engine.getDiagnostics(doc.uri).find(d => d.code === 'lint/zero-units');
        expect(diag).toBeDefined();
        expect(diag?.severity).toBe(4); // Hint
      });

      it('does not fire on bare 0, or on non-length units (0%, 0s)', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { padding: 0; opacity: 0; width: 0%; transition-delay: 0s; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/zero-units');
      });

      it('respects configure() disable', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/zero-units', 'ignore'));
        const doc = createDocument('css', '.a { margin: 0px; }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/zero-units');
      });
    });

    describe('invalidColorFunctionChannels (lint/invalid-color-function-channels)', () => {
      it('fires on invalid CSS color function arguments as an error', () => {
        const engine = createEngine();
        const doc = createDocument('css', '.a { color: hsl(120 50 50%); }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        const diag = engine.getDiagnostics(doc.uri).find(d => d.code === 'lint/invalid-color-function-channels');

        expect(diag).toBeDefined();
        expect(diag?.severity).toBe(1); // Error
      });

      it('does not fire in dialect files before value facts exist', () => {
        const engine = createEngine();
        const doc = createDocument('less', '.a { color: hsl(120 50 50%); }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/invalid-color-function-channels');
      });

      it('respects configure() disable', () => {
        const engine = createEngine();
        engine.configure(sevCfg('lint/invalid-color-function-channels', 'ignore'));
        const doc = createDocument('css', '.a { color: hsl(120 50 50%); }');
        engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
        expect(codesOf(engine, doc.uri)).not.toContain('lint/invalid-color-function-channels');
      });
    });

    it('lint rules stay tolerant: they fire despite a syntax error elsewhere', () => {
      const engine = createEngine();

      /*
       * The trailing `.bad { color: ) ;` region is malformed, but the earlier
       * empty ruleset and unknown property are still flagged off the tolerant
       * CST (the AST-based semantic path would yield nothing on invalid input).
       */
      const doc = createDocument('css', '.empty {}\n.a { color: red; colr: red; }\n.bad { color: ) ;');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
      const codes = codesOf(engine, doc.uri);
      expect(codes).toContain('lint/empty-rules');
      expect(codes).toContain('lint/unknown-property');
    });
  });

  describe('semantic tokens', () => {
    /*
     * Helper to decode semantic tokens data array
     * Format: [deltaLine, deltaStartChar, length, tokenType, tokenModifiers]
     */
    function decodeSemanticTokens(data: number[]): Array<{
      line: number;
      char: number;
      length: number;
      type: string;
      modifiers: number;
    }> {
      const tokens: Array<{ line: number; char: number; length: number; type: string; modifiers: number }> = [];
      let currentLine = 0;
      let currentChar = 0;

      for (let i = 0; i < data.length; i += 5) {
        const deltaLine = data[i]!;
        const deltaStartChar = data[i + 1]!;
        const length = data[i + 2]!;
        const typeIdx = data[i + 3]!;
        const tokenModifiers = data[i + 4]!;

        if (deltaLine === 0) {
          currentChar += deltaStartChar;
        } else {
          currentLine += deltaLine;
          currentChar = deltaStartChar;
        }

        const type = SEMANTIC_TOKEN_TYPES[typeIdx] ?? 'unknown';
        tokens.push({
          line: currentLine,
          char: currentChar,
          length,
          type,
          modifiers: tokenModifiers
        });
      }

      return tokens;
    }

    it('splits interpolated strings into separate tokens', () => {
      const engine = createEngine();
      const doc = createDocument('less', '@import "import/import-@{my_theme}-e.less";');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const semanticTokens = engine.getSemanticTokens(doc.uri);
      expect(semanticTokens).toBeDefined();
      expect(semanticTokens.data).toBeDefined();

      const tokens = decodeSemanticTokens(semanticTokens.data);

      // Find tokens on line 0 (the import line)
      const line0Tokens = tokens.filter(t => t.line === 0);

      /*
       * Should have separate tokens for:
       * - @import (namespace)
       * - " (string - opening quote)
       * - import/import- (string)
       * - @{my_theme} (variable)
       * - -e.less (string)
       * - " (string - closing quote)
       * - ; (operator)
       */

      const stringTokens = line0Tokens.filter(t => t.type === 'string');
      const variableTokens = line0Tokens.filter(t => t.type === 'variable');
      const namespaceTokens = line0Tokens.filter(t => t.type === 'namespace');

      // Should have at least 3 string tokens (opening quote, content parts, closing quote)
      expect(stringTokens.length).toBeGreaterThanOrEqual(3);

      // Should have 1 variable token for @{my_theme}
      expect(variableTokens.length).toBeGreaterThanOrEqual(1);

      // Should have 1 namespace token for @import
      expect(namespaceTokens.length).toBeGreaterThanOrEqual(1);
    });

    it('does not create missing-symbol diagnostics for interpolation in a string', () => {
      const engine = createEngine();
      const doc = createDocument('less', '@import "import/import-@{in}@{terpolation}.less";');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const diagnostics = engine.getDiagnostics(doc.uri);
      const varDiags = diagnostics.filter(d => d.code === 'var/undefined');
      expect(varDiags).toEqual([]);
    });
  });

  describe('document symbols', () => {
    it('returns symbols for at-rules, rulesets, and vars', () => {
      const engine = createEngine();
      const doc = createDocument(
        'scss',
        `
          $primary: red;
          @media screen { .a { color: $primary; } }
        `
      );
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const syms = engine.getDocumentSymbols(doc.uri);

      // Collect all symbols recursively (including children)
      const allSymbols: DocumentSymbol[] = [];
      const collect = (symbols: DocumentSymbol[]) => {
        for (const sym of symbols) {
          allSymbols.push(sym);
          if (sym.children && sym.children.length > 0) {
            collect(sym.children);
          }
        }
      };
      collect(syms);

      const names = allSymbols.map(s => s.name);
      const kinds = allSymbols.map(s => s.kind);

      expect(kinds).toContain(SymbolKind.Variable);
      expect(kinds).toContain(SymbolKind.Namespace);
      expect(kinds).toContain(SymbolKind.Class);

      expect(names.some(n => n.includes('@media'))).toBe(true);
      expect(names.some(n => n.includes('.a'))).toBe(true);
      expect(names.some(n => n.includes('$primary'))).toBe(true);
    });

    it('returns hierarchical symbols with nested structure', () => {
      const engine = createEngine();
      const doc = createDocument(
        'less',
        `
          @primary: red;
          @media (min-width: 768px) {
            .container {
              @secondary: blue;
              .button { color: @primary; }
            }
          }
        `
      );
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const syms = engine.getDocumentSymbols(doc.uri);

      // Find @media symbol
      const mediaSym = syms.find(s => s.name.includes('@media'));
      expect(mediaSym).toBeDefined();
      expect(mediaSym?.kind).toBe(SymbolKind.Namespace);

      // @media should have .container as a child
      expect(mediaSym?.children).toBeDefined();
      const containerSym = mediaSym?.children?.find(s => s.name.includes('.container'));
      expect(containerSym).toBeDefined();
      expect(containerSym?.kind).toBe(SymbolKind.Class);

      // .container should have @secondary and .button as children
      expect(containerSym?.children).toBeDefined();
      const secondarySym = containerSym?.children?.find(s => s.name.includes('@secondary'));
      expect(secondarySym).toBeDefined();
      expect(secondarySym?.kind).toBe(SymbolKind.Variable);

      const buttonSym = containerSym?.children?.find(s => s.name.includes('.button'));
      expect(buttonSym).toBeDefined();
      expect(buttonSym?.kind).toBe(SymbolKind.Class);
    });
  });

  describe('folding + selection ranges', () => {
    it('provides folding ranges for multi-line blocks', () => {
      const engine = createEngine();
      const doc = createDocument(
        'css',
        `
          @media screen {
            a {
              color: red;
            }
          }
        `
      );
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
      const folds = engine.getFoldingRanges(doc.uri);
      expect(folds.length).toBeGreaterThan(0);
      expect(folds.some(f => f.startLine < f.endLine)).toBe(true);
    });

    it('provides nested selection ranges at a position', () => {
      const engine = createEngine();
      const doc = createDocument('less', '.a { color: red; }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const pos = Position.create(0, 5); // inside selector block
      const ranges = engine.getSelectionRanges(doc.uri, [pos]);
      expect(ranges.length).toBe(1);

      // Ensure there is at least one parent range.
      expect(ranges[0]?.parent).toBeDefined();
    });
  });

  describe('rename', () => {
    let tempDir = '';
    afterEach(() => {
      if (tempDir && fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
      tempDir = '';
    });

    /*
     * Apply a WorkspaceEdit's edits for one uri to `text` (offsets computed
     * against `text`; edits are applied right-to-left so earlier ones stay valid).
     */
    function applyEdits(text: string, uri: string, edit: { changes?: Record<string, Array<{ range: { start: Position; end: Position }; newText: string }>> } | null): string {
      const doc = TextDocument.create(uri, 'less', 1, text);
      const edits = edit?.changes?.[uri] ?? [];
      const sorted = [...edits].sort((a, b) => doc.offsetAt(b.range.start) - doc.offsetAt(a.range.start));
      let out = text;
      for (const e of sorted) {
        const from = doc.offsetAt(e.range.start);
        const to = doc.offsetAt(e.range.end);
        out = out.slice(0, from) + e.newText + out.slice(to);
      }
      return out;
    }

    it('prepareRename yields the bare identifier of a Less variable', () => {
      const engine = createEngine();
      const doc = createDocument('less', '@primary: red;\na { color: @primary; }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const prep = engine.prepareRename(doc.uri, Position.create(1, 14));
      expect(prep).not.toBeNull();
      expect(prep?.placeholder).toBe('primary');
    });

    it('prepareRename returns null when the cursor is not on a symbol', () => {
      const engine = createEngine();
      const doc = createDocument('less', '@primary: red;\na { color: @primary; }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      // Cursor on the `red` value of the declaration — not a renameable symbol.
      const prep = engine.prepareRename(doc.uri, Position.create(0, 11));
      expect(prep).toBeNull();
    });

    it('renames every occurrence of a Less variable (declaration + references)', () => {
      const engine = createEngine();
      const src = '@primary: red;\na { color: @primary; }\nb { background: @primary; }';
      const doc = createDocument('less', src);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const edit = engine.rename(doc.uri, Position.create(1, 14), 'secondary');
      expect(edit).not.toBeNull();
      const edits = edit?.changes?.[doc.uri] ?? [];
      expect(edits.length).toBe(3);

      // Every edit rewrites only the bare identifier.
      expect(edits.every(e => e.newText === 'secondary')).toBe(true);

      const result = applyEdits(src, doc.uri, edit);
      expect(result).toBe('@secondary: red;\na { color: @secondary; }\nb { background: @secondary; }');
      expect(result).not.toContain('@primary');
    });

    it('tolerates a sigil in the requested new name', () => {
      const engine = createEngine();
      const src = '@primary: red;\na { color: @primary; }';
      const doc = createDocument('less', src);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const edit = engine.rename(doc.uri, Position.create(1, 14), '@brand');
      const result = applyEdits(src, doc.uri, edit);
      expect(result).toBe('@brand: red;\na { color: @brand; }');
    });

    it('renames an SCSS variable', () => {
      const engine = createEngine();
      const src = '$primary: red;\na { color: $primary; }';
      const doc = createDocument('scss', src);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const edit = engine.rename(doc.uri, Position.create(1, 14), 'accent');
      const edits = edit?.changes?.[doc.uri] ?? [];
      expect(edits.length).toBe(2);
      const doc2 = TextDocument.create(doc.uri, 'scss', 1, src);
      const sorted = [...edits].sort((a, b) => doc2.offsetAt(b.range.start) - doc2.offsetAt(a.range.start));
      let result = src;
      for (const e of sorted) {
        result = result.slice(0, doc2.offsetAt(e.range.start)) + e.newText + result.slice(doc2.offsetAt(e.range.end));
      }
      expect(result).toBe('$accent: red;\na { color: $accent; }');
    });

    it('renames a Less mixin, preserving the leading combinator', () => {
      const engine = createEngine();
      const src = '.button() { color: red; }\n.a { .button(); }';
      const doc = createDocument('less', src);
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const edit = engine.rename(doc.uri, Position.create(1, 7), 'btn');
      expect(edit).not.toBeNull();
      const result = applyEdits(src, doc.uri, edit);
      expect(result).toContain('.btn()');
      expect(result).not.toContain('.button');
    });

    it('renames a Less variable across files', () => {
      tempDir = fs.mkdtempSync(path.join(process.cwd(), 'rename-'));
      const varsFile = path.join(tempDir, 'vars.less');
      const mainFile = path.join(tempDir, 'main.less');
      fs.writeFileSync(varsFile, '@primary: red;');
      fs.writeFileSync(mainFile, '@import "vars";\n.a { color: @primary; }\n.b { background: @primary; }');

      const engine = createEngine();
      const varsUri = String(pathToFileURL(varsFile));
      const mainUri = String(pathToFileURL(mainFile));
      engine.open(varsUri, 'less', 1, fs.readFileSync(varsFile, 'utf-8'));
      engine.open(mainUri, 'less', 1, fs.readFileSync(mainFile, 'utf-8'));

      // Rename from the declaration in vars.less.
      const edit = engine.rename(varsUri, Position.create(0, 2), 'brand');
      expect(edit).not.toBeNull();
      expect((edit?.changes?.[varsUri] ?? []).length).toBe(1);
      expect((edit?.changes?.[mainUri] ?? []).length).toBe(2);
    });
  });

  describe('document links', () => {
    it('finds url() and @import links', () => {
      const engine = createEngine();
      const doc = createDocument('css', '@import "foo.css";\na { background: url("https://example.com/a.png"); }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
      const links = engine.getDocumentLinks(doc.uri);
      const targets = links.map(l => l.target);
      expect(targets.some(t => String(t).includes('foo.css'))).toBe(true);
      expect(targets).toContain('https://example.com/a.png');
    });

    it('omits relative links an unsaved buffer cannot resolve', () => {
      const engine = createEngine();
      const text = '@import "foo.less";\n.a { background: url(img/a.png); border-image: url("https://example.com/a.png"); }';
      engine.open('untitled:Untitled-1', 'less', 1, text);
      expect(engine.getDocumentLinks('untitled:Untitled-1').map(l => l.target)).toEqual(['https://example.com/a.png']);
    });

    it('handles Less @import options and repeated imports', () => {
      const engine = createEngine();
      const doc = createDocument(
        'less',
        [
          '@import "import/import-once-test-c";',
          '@import "import/import-once-test-c";',
          '@import "import/import-once-test-c.less";',
          '@import "import/deeper/import-once-test-a";',
          '@import (multiple) "import/import-test-f.less";',
          '@import (multiple) "import/import-test-f.less";'
        ].join('\n')
      );
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());
      const links = engine.getDocumentLinks(doc.uri);
      const targets = links.map(l => l.target);
      expect(targets.some(t => String(t).includes('import/import-once-test-c'))).toBe(true);
      expect(targets.some(t => String(t).includes('import/import-test-f.less'))).toBe(true);
    });
  });

  describe('color detection', () => {
    it('detects color keywords', async () => {
      const engine = createEngine();
      const doc = createDocument('css', 'a { color: red; background: blue; }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const colors = await engine.getDocumentColors(doc.uri);
      expect(colors.length).toBeGreaterThanOrEqual(2);

      // Check that we found red and blue
      const colorValues = colors.map((c) => {
        const r = Math.round(c.color.red * 255);
        const g = Math.round(c.color.green * 255);
        const b = Math.round(c.color.blue * 255);
        return `${r},${g},${b}`;
      });

      // Red is rgb(255, 0, 0)
      expect(colorValues).toContain('255,0,0');

      // Blue is rgb(0, 0, 255)
      expect(colorValues).toContain('0,0,255');
    });

    it('detects hex colors', async () => {
      const engine = createEngine();
      const doc = createDocument('css', 'a { color: #ff0000; background: #00ff00; }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const colors = await engine.getDocumentColors(doc.uri);
      expect(colors.length).toBeGreaterThanOrEqual(2);

      const colorValues = colors.map((c) => {
        const r = Math.round(c.color.red * 255);
        const g = Math.round(c.color.green * 255);
        const b = Math.round(c.color.blue * 255);
        return `${r},${g},${b}`;
      });

      // #ff0000 is red
      expect(colorValues).toContain('255,0,0');

      // #00ff00 is green
      expect(colorValues).toContain('0,255,0');
    });

    it('detects rgb() color functions', async () => {
      const engine = createEngine();
      const doc = createDocument('css', 'a { color: rgb(255, 0, 0); background: rgb(0, 128, 255); }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const colors = await engine.getDocumentColors(doc.uri);
      expect(colors.length).toBeGreaterThanOrEqual(2);

      const colorValues = colors.map((c) => {
        const r = Math.round(c.color.red * 255);
        const g = Math.round(c.color.green * 255);
        const b = Math.round(c.color.blue * 255);
        return `${r},${g},${b}`;
      });

      // rgb(255, 0, 0) is red
      expect(colorValues).toContain('255,0,0');

      // rgb(0, 128, 255) is a blue
      expect(colorValues).toContain('0,128,255');
    });

    it('detects hsl() color functions', async () => {
      const engine = createEngine();
      const doc = createDocument('css', 'a { color: hsl(0, 100%, 50%); background: hsl(120, 100%, 50%); }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const colors = await engine.getDocumentColors(doc.uri);
      expect(colors.length).toBeGreaterThanOrEqual(2);

      const colorValues = colors.map((c) => {
        const r = Math.round(c.color.red * 255);
        const g = Math.round(c.color.green * 255);
        const b = Math.round(c.color.blue * 255);
        return `${r},${g},${b}`;
      });

      // hsl(0, 100%, 50%) is red (approximately 255, 0, 0)
      expect(colorValues.some(v => v.startsWith('255,0,0') || v.startsWith('254,0,0'))).toBe(true);

      // hsl(120, 100%, 50%) is green (approximately 0, 255, 0)
      expect(colorValues.some(v => v.startsWith('0,255,0') || v.startsWith('0,254,0'))).toBe(true);
    });

    it('detects rgba() color functions with alpha', async () => {
      const engine = createEngine();
      const doc = createDocument('css', 'a { color: rgba(255, 0, 0, 0.5); }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const colors = await engine.getDocumentColors(doc.uri);
      expect(colors.length).toBeGreaterThanOrEqual(1);

      const color = colors[0]!;
      expect(Math.round(color.color.red * 255)).toBe(255);
      expect(Math.round(color.color.green * 255)).toBe(0);
      expect(Math.round(color.color.blue * 255)).toBe(0);
      expect(color.color.alpha).toBeCloseTo(0.5, 1);
    });

    it('detects Less color functions (rgb, hsl)', async () => {
      const engine = createEngine();
      const doc = createDocument('less', 'a { color: rgb(128, 64, 32); background: hsl(240, 50%, 50%); }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const colors = await engine.getDocumentColors(doc.uri);
      expect(colors.length).toBeGreaterThanOrEqual(2);

      const colorValues = colors.map((c) => {
        const r = Math.round(c.color.red * 255);
        const g = Math.round(c.color.green * 255);
        const b = Math.round(c.color.blue * 255);
        return `${r},${g},${b}`;
      });

      // rgb(128, 64, 32)
      expect(colorValues).toContain('128,64,32');
    });

    it('handles invalid color functions gracefully', async () => {
      const engine = createEngine();

      // rgb() with wrong number of arguments or invalid values
      const doc = createDocument('css', 'a { color: rgb(255); background: rgb(256, 0, 0); }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      // Should not throw, but may or may not detect colors depending on evaluation
      const colors = await engine.getDocumentColors(doc.uri);

      // Should still work (might detect some colors or none, but shouldn't crash)
      expect(Array.isArray(colors)).toBe(true);
    });

    it('handles color functions with variables (should not evaluate)', async () => {
      const engine = createEngine();

      // Less variable in color function - should not be evaluated
      const doc = createDocument('less', '@r: 255;\na { color: rgb(@r, 0, 0); }');
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const colors = await engine.getDocumentColors(doc.uri);

      /*
       * Since @r is a variable, the function can't be statically evaluated
       * So we might not get a color, but it shouldn't crash
       */
      expect(Array.isArray(colors)).toBe(true);
    });

    it('detects multiple color formats in one document', async () => {
      const engine = createEngine();
      const doc = createDocument(
        'css',
        `
          a { color: red; }
          b { color: #00ff00; }
          c { color: rgb(0, 0, 255); }
          d { color: hsl(60, 100%, 50%); }
        `
      );
      engine.open(doc.uri, doc.languageId, doc.version, doc.getText());

      const colors = await engine.getDocumentColors(doc.uri);
      expect(colors.length).toBeGreaterThanOrEqual(4);

      const colorValues = colors.map((c) => {
        const r = Math.round(c.color.red * 255);
        const g = Math.round(c.color.green * 255);
        const b = Math.round(c.color.blue * 255);
        return `${r},${g},${b}`;
      });

      // Should have red, green, blue, and yellow (from hsl)
      expect(colorValues).toContain('255,0,0'); // red
      expect(colorValues).toContain('0,255,0'); // green (#00ff00)
      expect(colorValues).toContain('0,0,255'); // blue (rgb)
      // Yellow from hsl(60, 100%, 50%) is approximately 255, 255, 0
      expect(colorValues.some(v => v.startsWith('255,255,0') || v.startsWith('254,254,0'))).toBe(true);
    });
  });
});
