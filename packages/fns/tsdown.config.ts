/* eslint-disable @typescript-eslint/naming-convention -- entry keys are output paths, not identifiers. */
import { fileURLToPath } from 'node:url';
import { defineConfig, type UserConfig } from 'tsdown';

/** What a page imports of the Less built-ins (ledger A4): those defined by a CSS form computed over known values, without the evaluator that prints one. */
const knownForms: UserConfig['plugins'] = {
  name: 'known-forms',
  resolveId: { order: 'pre', handler: id => id === '@jesscss/core/form'
    ? { id: '@jesscss/core/known-form', external: true }
    : id.endsWith('/css-forms.generated.js') ? fileURLToPath(new URL('./src/less/css-forms.known.generated.ts', import.meta.url)) : undefined }
};

const shared: UserConfig = {
  format: ['esm', 'cjs'],
  dts: true,
  clean: false,
  outDir: './lib',
  platform: 'node',
  fixedExtension: false,
  hash: false,
  deps: {
    onlyBundle: false
  },
  outputOptions(options, format) {
    if (format === 'cjs') {
      return {
        ...options,
        exports: 'named'
      };
    }
    return options;
  }
};

export default defineConfig([{
  ...shared,
  clean: true,
  entry: {
    index: './src/index.ts',
    registry: './src/registry.ts',
    'less/index': './src/less/index.ts',
    'less/registry': './src/less/registry.ts',
    'sass/index': './src/sass/index.ts',
    'sass/registry': './src/sass/registry.ts',
    'sass/color/index': './src/sass/color/index.ts',
    'sass/list/index': './src/sass/list/index.ts',
    'sass/map/index': './src/sass/map/index.ts',
    'sass/selector/index': './src/sass/selector/index.ts',
    'sass/math/index': './src/sass/math/index.ts',
    'sass/string/index': './src/sass/string/index.ts',
    'shared/index': './src/shared/index.ts',
    runtime: './src/runtime.ts'
  }
}, {
  ...shared,
  entry: {
    'less/runtime': './src/less/runtime.ts',
    'less/bodies': './src/less/bodies.ts'
  },
  plugins: knownForms
}]);
