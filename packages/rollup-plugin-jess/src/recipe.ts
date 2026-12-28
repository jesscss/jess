import type { Compiler } from 'jess';

/* The compiler's data for the runtime module (core `ExportRuntimeData`), as `jess` types it. */
export type RenderResult = Awaited<ReturnType<Compiler['renderToResult']>>;
export type ExportRuntimeData = NonNullable<RenderResult['runtime']>;
