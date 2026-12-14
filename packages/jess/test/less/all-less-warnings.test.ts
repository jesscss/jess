import { describe, it, expect } from 'vitest';
import * as glob from 'glob';
import * as path from 'path';
import { existsSync, readFileSync } from 'fs';
import { Compiler } from '../../src/index.js';
import { lessHarnessFunctionsPlugin, resolveLessTestDataRoot, withFixtureTimeout } from '../test-utils.js';
import lessPlugin from '@jesscss/plugin-less';
import { lessCompatPlugin } from '@jesscss/plugin-less-compat';

/**
 * Less diagnostic corpus (`tests-warnings`). Each fixture is input Less that
 * compiles with diagnostics. Its `.txt` is a JSON array of the diagnostics the
 * compile reports, errors first, then warnings, in order; no `.txt` means none.
 * Of each entry, the code, phase, message, reason, fix, line and column are
 * compared (the file and source-line fields are not). A `.css` beside the
 * fixture is the expected output. Default options: nested output.
 */
const TD = resolveLessTestDataRoot();
const COMPARED = ['code', 'phase', 'message', 'reason', 'fix', 'line', 'column'] as const;

type Diagnostic = Partial<Record<(typeof COMPARED)[number], unknown>>;

const compared = (diagnostic: Diagnostic): Diagnostic =>
  Object.fromEntries(COMPARED.filter(key => key in diagnostic).map(key => [key, diagnostic[key]]));

/** A fixture's `.txt`: a JSON array of diagnostic objects. */
function expectedDiagnostics(file: string): Diagnostic[] {
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(parsed) || !parsed.every((entry): entry is Diagnostic => typeof entry === 'object' && entry !== null)) {
    throw new Error(`${file}: expected a JSON array of diagnostics`);
  }
  return parsed;
}

function makeCompiler() {
  return new Compiler({
    compile: {
      jsReadRoot: TD,
      plugins: [lessPlugin(), lessCompatPlugin({ plugins: [lessHarnessFunctionsPlugin] })]
    }
  });
}

describe('Less diagnostic corpus (tests-warnings)', () => {
  const files = glob.sync(path.join(TD, 'tests-warnings/**/*.less')).map(f => path.relative(TD, f)).sort();
  if (files.length === 0) {
    it.skip('the test data has no tests-warnings corpus', () => {});
    return;
  }

  files.forEach((file) => {
    it(file, async () => {
      const lessPath = path.join(TD, file);
      const txt = lessPath.replace(/\.less$/, '.txt');
      const css = lessPath.replace(/\.less$/, '.css');
      const expected = existsSync(txt) ? expectedDiagnostics(txt) : [];
      const result = await withFixtureTimeout(file, () => makeCompiler().renderToResult(lessPath, { breakOnError: false, suppressWarnings: true }));
      const actual = [...result.errors, ...result.warnings] as Diagnostic[];
      expect(actual.map(compared)).toEqual(expected.map(compared));
      if (existsSync(css)) {
        expect(result.css).toBe(readFileSync(css, 'utf8'));
      }
    });
  });
});
