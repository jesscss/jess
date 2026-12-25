import { readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsdown';
import parseman from 'parseman/plugin';
import { grammarVariantBuilds, parserEntryBuild } from '../../../../tools/tsdown/grammar-variants.mts';

/*
 * `parse-error` is reached from both the public entries and the grammar
 * reductions, so it is emitted once and shared: bundling a copy into each
 * variant would give the error classes two identities and break `instanceof`
 * for callers that catch them.
 */
const SHARED = ['parse-error'];

/*
 * Keep the compose base and its provenance sources EXTERNAL in every emitted
 * artifact instead of inlining them as locals. `cssBaseRules` (from
 * `@jesscss/css-parser/grammar/base`) carries css's recognition + reducer rules by
 * spreading `@jesscss/parser-shared` recognition and `@jesscss/core/ast`
 * helpers via its runtime `parseman.composedPieces` — and the downstream
 * compose analyzer can only follow that spread statically when those grammars
 * stay resolvable imports. Bundled as locals the spread is unfollowable and a
 * cross-package `compose([cssBaseRules, delta])` silently drops the inherited
 * rules, leaving a runtime `compose()` that throws. (Mirrors css-parser's
 * PARSER_SHARED_EXTERNAL.)
 */
const COMPOSE_EXTERNAL = [
  /^@jesscss\/css-parser(\/|$)/,
  /^@jesscss\/parser-shared(\/|$)/,
  /^@jesscss\/core(\/|$)/
];

const here = dirname(fileURLToPath(import.meta.url));
const bootstrap = resolve(here, '../../../jess/node_modules/bootstrap-less-port/less');

/*
 * Selective assembly, as in css-parser: generated code for the sites this corpus calls
 * most, not for the ones a static estimate ranks first. Against the estimate, marginal
 * instructions per parse fell 4% on `benchmark.less`, 3% on Bootstrap and 2% on the Less
 * test data, which is not in the corpus, and `lib/grammar/ast.js` lost 10 kB. A larger
 * `assemblyBudget` (0.56, 0.6) added bytes and no speed; this one is the smallest that
 * keeps the 75 precompiled functions the artifact check requires (0.57 gives 74).
 */
const ASSEMBLY = {
  assemblyBudget: 0.585,
  assemblyProfile: {
    entry: 'Stylesheet',
    files: [
      resolve(here, '../../../jess/benchmark/benchmark.less'),
      ...readdirSync(bootstrap, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.less')).sort().map(f => resolve(bootstrap, f))
    ],

    /* The parse-state readers the grammar's gates call; the corpus run has no module around them. */
    scope: {
      contextOf: (state?: { context?: string }) => state?.context,
      valueStopOf: (state?: { valueStop?: string }) => state?.valueStop,
      selectorCaptureOfState: (state?: { selectorCapture?: object }) => state?.selectorCapture
    }
  }
};

/*
 * A gate passed by name (`gate: insideFallback`) is looked up when parseman reads the
 * grammar, before it sets `scope`, and only as a global.
 */
Object.assign(globalThis, {
  insideFallback: (state?: { context?: string }) => state?.context === 'var-fallback',
  outsideFallback: (state?: { context?: string }) => state?.context !== 'var-fallback'
});

export default defineConfig([
  parserEntryBuild({
    entry: {
      index: './src/index.ts',
      cst: './src/cst.ts',
      positions: './src/positions.ts',
      'cst/positions': './src/cst/positions.ts'
    },
    shared: SHARED,
    external: COMPOSE_EXTERNAL,
    plugins: [parseman.rolldown(ASSEMBLY)]
  }),
  ...grammarVariantBuilds({ shared: SHARED, external: COMPOSE_EXTERNAL, plugins: [parseman.rolldown(ASSEMBLY)] })
]);
