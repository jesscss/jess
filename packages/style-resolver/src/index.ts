import * as path from 'node:path';

export type StyleLang = 'css' | 'less' | 'scss' | 'jess';

export type FsLike = {
  exists(filePath: string): boolean;
};

export type StylesConfig = {
  /** Project root; used as an optional search base. */
  rootDir?: string;

  /** Less-style include paths. */
  includePaths?: string[];

  /** SCSS-style load paths. */
  loadPaths?: string[];
};

export type ImportStatement = {
  lang: StyleLang;
  statement: 'import' | 'use';
  specifier: string;
  options?: string[];
  specifierRange: { startOffset: number; endOffset: number };
};

export type ResolveResult = {
  filePath: string;
  resolvedBy: 'exact' | 'extension' | 'partial' | 'index' | 'loadPath';
};

export type ResolveImportOptions = {
  lang: StyleLang;

  /** `@import` when unset. */
  statement?: ImportStatement['statement'];
  fromFilePath: string;
  specifier: string;
  config?: StylesConfig;
};

function uniq<T>(items: T[]): T[] {
  const out: T[] = [];
  const seen = new Set<T>();
  for (const it of items) {
    if (seen.has(it)) {
      continue;
    }
    seen.add(it);
    out.push(it);
  }
  return out;
}

function stripQueryHash(input: string): { filePart: string; suffix: string } {
  const m = input.match(/^([^?#]+)([?#].*)?$/);
  return { filePart: m?.[1] ?? input, suffix: m?.[2] ?? '' };
}

/*
 * Intentionally tolerant extraction for editor features (not a full parser).
 * Supports:
 * - @import "x";
 * - @import (multiple, reference) "x";
 * - @use "x";
 * - @import url("x");
 */
export function extractImports(sourceText: string, lang: StyleLang): ImportStatement[] {
  const out: ImportStatement[] = [];

  /*
   * options: (a, b) blocks (Less)
   * optional url(
   * then a quoted string
   */
  const re = /@(import|use)\s*(?:\(([^)]*)\)\s*)*(?:url\(\s*)?(?:'([^']+)'|"([^"]+)")/g;
  for (let m: RegExpExecArray | null; (m = re.exec(sourceText));) {
    const optionsRaw = m[2] ?? '';
    const options = optionsRaw
      ? optionsRaw.split(',').map(s => s.trim()).filter(Boolean)
      : undefined;

    const spec = m[3] ?? m[4] ?? '';
    if (!spec) {
      continue;
    }

    const startInMatch = m[3] != null ? m[0].indexOf(m[3]) : m[0].indexOf(m[4] ?? '');
    const startOffset = m.index + startInMatch;
    const endOffset = startOffset + spec.length;

    out.push({
      lang,
      statement: m[1] === 'use' ? 'use' : 'import',
      specifier: spec,
      options,
      specifierRange: { startOffset, endOffset }
    });
  }

  return out;
}

/**
 * The names a Less import tries, in order: `foo` is `foo.less`, then `foo`;
 * `theme.txt` is itself, then `theme.txt.less`; `foo.less` is only itself.
 */
export function expandLessImportCandidates(importPath: string): string[] {
  const ext = path.extname(importPath);
  if (ext === '.less') {
    return [importPath];
  }
  return ext ? [importPath, `${importPath}.less`] : [`${importPath}.less`, importPath];
}

/**
 * The names a Sass import tries, in Sass's order: the file, then the folder's
 * index, each as a partial too, and `.css` after the Sass syntaxes. Only
 * `.scss`, `.sass` and `.css` are extensions to Sass: `foo.v2` is `foo.v2.scss`.
 * `importOnly` is for `@import`, which prefers an import-only file
 * (`foo.import.scss`) that `@use` and `@forward` never see.
 */
export function expandScssImportCandidates(importPath: string, importOnly = false): string[] {
  const partials = (file: string): string[] => {
    const base = path.basename(file);
    return base.startsWith('_') ? [file] : [file, path.join(path.dirname(file), `_${base}`)];
  };
  const marks = importOnly ? ['.import', ''] : [''];
  const ext = path.extname(importPath);
  if (SASS_EXTENSIONS.includes(ext)) {
    return marks.flatMap(mark => partials(importPath.slice(0, -ext.length) + mark + ext));
  }
  return [importPath, path.join(importPath, 'index')]
    .flatMap(name => marks.flatMap(mark => SASS_EXTENSIONS.flatMap(added => partials(name + mark + added))));
}

const SASS_EXTENSIONS = ['.scss', '.sass', '.css'];

export function resolveImport(fs: FsLike, opts: ResolveImportOptions): ResolveResult | null {
  const specifier = opts.specifier.trim();
  if (!specifier) {
    return null;
  }

  // Don’t resolve URLs here.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(specifier) || specifier.startsWith('data:')) {
    return null;
  }

  const { filePart, suffix } = stripQueryHash(specifier);

  const fromDir = path.dirname(opts.fromFilePath);
  const cfg = opts.config ?? {};
  const searchPaths: string[] = [fromDir];
  if (opts.lang === 'less' && Array.isArray(cfg.includePaths)) {
    searchPaths.push(...cfg.includePaths);
  }
  if (opts.lang === 'scss' && Array.isArray(cfg.loadPaths)) {
    searchPaths.push(...cfg.loadPaths);
  }
  if (cfg.rootDir) {
    searchPaths.push(cfg.rootDir);
  }

  const candidatesRel =
    opts.lang === 'less'
      ? expandLessImportCandidates(filePart)
      : opts.lang === 'scss'
        ? expandScssImportCandidates(filePart, opts.statement !== 'use')
        : [filePart.endsWith('.css') ? filePart : `${filePart}.css`, filePart];

  const candidatesAbs: Array<{ p: string; resolvedBy: ResolveResult['resolvedBy'] }> = [];
  for (const baseDir of uniq(searchPaths)) {
    for (const rel of candidatesRel) {
      const abs = path.resolve(baseDir, rel);
      candidatesAbs.push({ p: abs, resolvedBy: baseDir === fromDir ? 'exact' : 'loadPath' });
    }
  }

  for (const c of candidatesAbs) {
    if (fs.exists(c.p)) {
      return { filePath: c.p + suffix, resolvedBy: c.resolvedBy };
    }
  }

  return null;
}
