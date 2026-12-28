import { defineConfig } from 'tsdown';
import { createSingleEntryConfig } from '../../tools/tsdown/single-entry.mts';

/* `vite-aliases` is a file of its own: the script sandbox loads it, and could not load the plugin. */
export default defineConfig(createSingleEntryConfig({
  // eslint-disable-next-line @typescript-eslint/naming-convention -- entry keys are output paths, not identifiers.
  entry: { index: './src/index.ts', 'vite-aliases': './src/vite-aliases.ts' },
  outputOptions: (options, format) => format === 'cjs' ? { ...options, exports: 'named' } : options
}));
