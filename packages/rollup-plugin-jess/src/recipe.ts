import type { Compiler } from 'jess';

/* The compiler's data for the runtime module (core `ExportRuntimeData`), as `jess` types it. */
export type RenderResult = Awaited<ReturnType<Compiler['renderToResult']>>;
export type ExportRuntimeData = NonNullable<RenderResult['runtime']>;
export type ExportRecipe = ExportRuntimeData['derived'][string];
export type ExportCall = Extract<ExportRecipe, { fn: unknown }>;
export type ExportText = Extract<ExportRecipe, { join: unknown }>;
export type ExportArg = ExportCall['args'][number];
export type ExportColor = Extract<ExportArg, { color: unknown }>;
export type ExportTest = NonNullable<Extract<ExportRecipe, { if: unknown }>['if'][number][0]>;
export type TestArg = Extract<ExportTest, { g: 'cmp' | 'match' }>['left'];
