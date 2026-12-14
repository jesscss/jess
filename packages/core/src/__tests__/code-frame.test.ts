import { describe, expect, it, vi } from 'vitest';
import { INJECTED_TEXT_NOTE, evalErrorFrameFrom, extractRelevantLines, lineColAt } from '../error/code-frame.js';
import { inAuthoredFile, type WarningDiagnostic } from '../error/diagnostics.js';
import { stampEvalErrorLocation } from '../error/eval-error-location.js';

describe('code-frame source index', () => {
  it('returns correct locations and frame slices for CRLF source without splitting it', () => {
    const source = 'first\r\nsecond\r\nthird\r\n';
    const file = { source };

    expect(lineColAt(source, source.indexOf('second'), file)).toEqual({ line: 2, column: 1 });
    expect(lineColAt(source, source.indexOf('third') + 3, file)).toEqual({ line: 3, column: 4 });
    expect(extractRelevantLines(source, 2, 1, file)).toEqual({
      1: 'first',
      2: 'second',
      3: 'third'
    });
  });

  /*
   * Ledger O16: a diagnostic in the authored file counts from its first authored
   * character, past text a host prepended (`banner`, `globalVars`); the legacy
   * eval seam's generic-error frame counts the same way.
   */
  it('frames a stamped eval error in the file as written, past prepended text', () => {
    const prepared = '@g1: 1;\n@g2: 2;\n.a {\n  b: c;\n}\n';
    const file = { source: prepared, sourceOffset: prepared.indexOf('.a') };
    const error = new TypeError('boom');
    const at = prepared.indexOf('b: c');
    stampEvalErrorLocation(error, at, at + 4, file);
    expect(evalErrorFrameFrom(error)).toEqual({
      line: 2,
      column: 3,
      endLine: 2,
      endColumn: 7,
      lines: { 1: '.a {', 2: '  b: c;', 3: '}' }
    });

    // A position in the prepended text is counted there and says so.
    const injected = new TypeError('boom');
    const at2 = prepared.indexOf('@g2');
    stampEvalErrorLocation(injected, at2, at2 + 3, file);
    expect(evalErrorFrameFrom(injected)).toMatchObject({ line: 2, column: 1, note: INJECTED_TEXT_NOTE });
  });

  /*
   * Every preset entry re-positions its parse diagnostics in the prepared text.
   * They share the file's one line index: indexing reads each character once,
   * so a re-index per diagnostic would read the source once per diagnostic.
   */
  it('re-positions many parse warnings in prepared text from one line index', () => {
    const source = '@g: 1;\n' + 'a\n'.repeat(1000);
    const owner = { sourceOffset: 7, sourceEnd: source.length };
    const warning: WarningDiagnostic = { code: 'parse/x', phase: 'parse', message: 'm', reason: 'r', fix: 'f', line: 3, column: 1 };
    const reads = vi.spyOn(String.prototype, 'charCodeAt');
    try {
      for (let n = 0; n < 50; n++) {
        expect(inAuthoredFile(warning, source, owner)).toMatchObject({ line: 2, column: 1 });
      }
      expect(reads.mock.calls.length).toBeLessThan(source.length * 2);
    } finally {
      reads.mockRestore();
    }
  });

  it('refreshes the per-file index when that file supplies different source', () => {
    const file = {};
    expect(lineColAt('one\ntwo', 4, file)).toEqual({ line: 2, column: 1 });
    expect(lineColAt('one\ntwo\nthree', 8, file)).toEqual({ line: 3, column: 1 });
  });
});
