import { defineConfig } from 'tsdown';
import { createSingleEntryConfig } from '../../tools/tsdown/single-entry.mts';

/* Two entries, so the code they share is a chunk of its own, loaded once. */
export default defineConfig(createSingleEntryConfig({
  entry: ['./src/index.ts', './src/shared.ts'],
  outputOptions: (options, format) => format === 'cjs' ? { ...options, exports: 'named' } : options
}));
