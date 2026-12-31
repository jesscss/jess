/**
 * Loads published Less libraries' CSS in Chrome and compares computed styles.
 *
 *   pnpm run verify:libraries              every library, against accepted.json
 *   pnpm run verify:libraries -- uikit     the entries whose name contains `uikit`
 *   pnpm run verify:libraries -- --update  record what is measured, keeping reasons
 *
 * Compared per library, at two widths: Less 4 with our default output, Less 4 with our
 * output under LESS4_SETTINGS (a count only), and our nested output with our collapsed
 * output, each on one element per selector. Then Less 4 with the first two on `markup/`,
 * the library's own components: what a page would show. A difference that is not in accepted.json fails, and so does a
 * recorded one that is gone. Each entry is also imported hidden (`@import (reference)`), hidden with
 * its `extend` class extended, and in a rule, and the rules written are counted. Needs built packages and an installed Google Chrome
 * (PUPPETEER_EXECUTABLE_PATH names another browser; it must support CSS nesting).
 */
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import * as csstree from 'css-tree';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const cache = process.env.JESS_LIBRARY_CACHE ?? path.join(os.tmpdir(), 'jess-library-check');
const acceptedFile = path.join(here, 'accepted.json');

/** The Less 5 options that bring Less 4 output back. */
const LESS4_SETTINGS = { output: { collapseNesting: 'concat' }, less: { unitMode: 'loose' } };

const WIDTHS = [1280, 375];

/** The reason `--update` files a new difference under, until someone writes the real one. */
const UNEXPLAINED = 'TODO: say why';
const LESS4 = 'less@4.9.1';

/** Each library's pinned package, its entry files, and the options it is written for. */
const LIBRARIES = [
  { pkg: 'bootstrap@3.4.1', extend: '.btn', entries: ['less/bootstrap.less', 'less/theme.less'], markup: ['bootstrap3.html'] },
  { pkg: 'antd@4.24.16', extend: '.ant-btn', entries: ['dist/antd.less', 'dist/antd.dark.less'], less: { javascriptEnabled: true }, markup: ['antd-ltr.html', 'antd-rtl.html'] },
  { pkg: 'antd@3.26.20', extend: '.ant-btn', entries: ['dist/antd.less'], less: { javascriptEnabled: true, math: 'always' } },
  { pkg: 'ng-zorro-antd@15.1.0', extend: '.ant-btn', entries: ['ng-zorro-antd.less'], less: { javascriptEnabled: true } },

  // UIkit's own build passes `rewriteUrls`, which `data-uri()` needs to find its images.
  { pkg: 'uikit@3.21.13', extend: '.uk-button', entries: ['src/less/uikit.less', 'src/less/uikit.theme.less'], less: { rewriteUrls: 'all' } },
  { pkg: 'font-awesome@4.7.0', extend: '.fa', entries: ['less/font-awesome.less'] },
  { pkg: '@fortawesome/fontawesome-free@5.15.4', extend: '.fa-lg', entries: ['less/fontawesome.less'] },
  { pkg: 'ionicons@2.0.1', extend: '.ion-ionic', entries: ['less/ionicons.less'] },
  { pkg: 'admin-lte@2.4.18', extend: '.btn', entries: ['build/less/AdminLTE.less', 'build/bootstrap-less/bootstrap.less'] },

  // Its install guide has you copy `theme.config.example`.
  { pkg: 'semantic-ui-less@2.5.0', extend: '.ui.button', entries: ['semantic.less'], less: { math: 'always' }, copy: ['theme.config.example', 'theme.config'], markup: ['semantic.html'] },
  { pkg: 'view-design@4.7.0', extend: '.ivu-btn', entries: ['src/styles/index.less'], less: { javascriptEnabled: true, math: 'always' } }
];

/** In a `node_modules`, as in a project: the sandbox a stylesheet with inline JavaScript compiles in reads the folder around it. */
const folderOf = pkg => path.join(cache, 'node_modules', pkg.replace(/\W+/g, '_'));

/** Unpack one published package into the cache, once. Its install scripts never run. */
async function unpack(pkg) {
  const folder = folderOf(pkg);
  if (existsSync(folder)) {
    return;
  }
  const partial = `${folder}.partial-${process.pid}`;
  mkdirSync(partial, { recursive: true });
  const { stdout } = await run('npm', ['pack', pkg, '--silent', '--pack-destination', partial], { cwd: partial });
  await run('tar', ['-xzf', path.join(partial, stdout.trim()), '-C', partial, '--strip-components', '1']);
  const { copy } = LIBRARIES.find(library => library.pkg === pkg);
  if (copy) {
    copyFileSync(path.join(partial, copy[0]), path.join(partial, copy[1]));
  }
  renameSync(partial, folder);
}

async function installLess4() {
  const folder = folderOf(LESS4);
  if (!existsSync(path.join(folder, 'node_modules/less/package.json'))) {
    mkdirSync(folder, { recursive: true });
    await run('npm', ['install', LESS4, '--prefix', folder, '--ignore-scripts', '--no-audit', '--no-fund', '--silent']);
  }
}

/** The rules of flat `css` that declare something. */
export function rulesOf(css) {
  const rules = [];
  csstree.walk(csstree.parse(css), {
    visit: 'Rule',
    enter(rule) {
      const body = csstree.generate(rule.block);

      // A library's comments, imported in a rule, are rules with nothing in them.
      if (body !== '{}') {
        rules.push({ header: csstree.generate(rule.prelude), body });
      }
    }
  });
  return rules;
}

/** The CSS `@import`s of `css` that follow a rule: a browser loads none of them, which no computed style shows. */
export function lateImports(css) {
  const nodes = csstree.parse(css).children.toArray();
  const first = nodes.findIndex(({ type }) => type === 'Rule');
  return nodes.filter((node, i) => first !== -1 && i > first && node.type === 'Atrule' && node.name === 'import').map(node => csstree.generate(node));
}

/** Compile one entry each way. Runs in a process of its own, so entries compile in parallel. */
async function compile(pkg, entry) {
  const { less: options, extend: selector } = LIBRARIES.find(library => library.pkg === pkg);
  const filename = path.join(folderOf(pkg), entry);
  const source = readFileSync(filename, 'utf8');
  const less4 = createRequire(path.join(folderOf(LESS4), 'package.json'))('less');
  const { Compiler } = await import(pathToFileURL(path.join(root, 'packages/jess/lib/index.js')).href);
  const less5 = async ({ output = {}, less = {}, code = source }) => {
    const compiler = new Compiler({ language: { less: { ...options, ...less } }, output: { collapseNesting: false, ...output } });
    const result = await compiler.renderToResult({ source: code, filePath: filename, language: 'less' }, { suppressWarnings: true });
    if (result.errors.length > 0) {
      const [{ reason, message, filePath, line }] = result.errors;
      throw new Error(`${pkg} ${entry}: ${reason ?? message} (${filePath}:${line})`);
    }
    return result.css;
  };

  /* The same entry as a project imports it: hidden, hidden and extended, and in a rule. */
  const imported = async code => rulesOf(await less5({ code, output: { collapseNesting: true } }));
  const sheet = `"${path.basename(filename)}"`;
  const extended = `.library-check:extend(${selector} all) {}`;
  const byExtend = rules => rules.filter(({ header }) => header.includes('.library-check')).map(({ body }) => body);
  const [hidden, revealed, shown, scoped, plain] = await Promise.all([
    `@import (reference) ${sheet};`,
    `@import (reference) ${sheet}; ${extended}`,
    `@import ${sheet}; ${extended}`,
    `.scope { @import ${sheet}; }`,
    `@import ${sheet};`
  ].map(imported));
  const [had, wants] = [byExtend(revealed), byExtend(shown)];
  const imports = `hidden writes ${hidden.length} rules; extending ${selector} in it ${had.join() === wants.join() ? `the ${had.length} a plain import gives` : `${had.length} of ${wants.length}`}; in a rule ${scoped.length} of ${plain.length}`;
  const nested = await less5({});
  const late = lateImports(nested);
  if (late.length > 0) {
    throw new Error(`${pkg} ${entry}: ${late.join(' ')} follows a rule, so no browser loads it`);
  }
  return {
    imports,
    less4: (await less4.render(source, { ...options, filename })).css,
    nested,
    collapsed: await less5({ output: { collapseNesting: true } }),
    settings: await less5(LESS4_SETTINGS)
  };
}

/** `{ selector: "property: a -> b; …" }`, with a width in front of what differs at only one of them. */
export function merge(results) {
  const at = results.map(({ by, lost }) => ({
    ...Object.fromEntries(Object.entries(by).map(([selector, found]) => [selector, found.join('; ')])),
    ...Object.fromEntries(lost.map(rule => [rule.slice(0, 160), 'missing']))
  }));
  const [wide, narrow] = at;
  return Object.fromEntries([...new Set(at.flatMap(Object.keys))].sort().map(selector => [
    selector,
    wide[selector] === narrow[selector]
      ? wide[selector]
      : WIDTHS.flatMap((width, i) => (at[i][selector] === undefined ? [] : [`at ${width}px ${at[i][selector]}`])).join(' | ')
  ]));
}

/** What `measured` has that the recorded reasons do not, and the other way round. */
export function changes(recorded, measured) {
  const known = Object.assign({}, ...Object.values(recorded));
  return [
    ...Object.entries(measured).filter(([selector, found]) => known[selector] !== found).map(([selector, found]) =>
      (known[selector] === undefined ? `new: ${selector}\n      ${found}` : `changed: ${selector}\n      was ${known[selector]}\n      now ${found}`)),
    ...Object.keys(known).filter(selector => measured[selector] === undefined).map(selector => `gone: ${selector}\n      was ${known[selector]}`)
  ];
}

/** `measured` filed under the reasons already recorded for it; the rest needs one written. */
export function record(recorded, measured) {
  const filed = {};
  const reasonOf = Object.fromEntries(Object.entries(recorded).flatMap(([reason, found]) => Object.keys(found).map(selector => [selector, reason])));
  for (const [selector, found] of Object.entries(measured)) {
    (filed[reasonOf[selector] ?? UNEXPLAINED] ??= {})[selector] = found;
  }
  return filed;
}

async function main() {
  const args = process.argv.slice(2).filter(arg => arg !== '--');
  const update = args.includes('--update');
  const only = args.find(arg => !arg.startsWith('--')) ?? '';
  const started = Date.now();
  mkdirSync(cache, { recursive: true });
  const work = LIBRARIES.flatMap(({ pkg, entries }) => entries.map(entry => ({ pkg, entry, name: `${pkg} ${entry}` })))
    .filter(({ name }) => name.includes(only));
  await Promise.all([installLess4(), ...new Set(work.map(({ pkg }) => pkg))].map(job => (typeof job === 'string' ? unpack(job) : job)));
  const installed = Date.now();

  const accepted = existsSync(acceptedFile) ? JSON.parse(readFileSync(acceptedFile, 'utf8')) : {};
  const { default: puppeteer } = await import('puppeteer');
  const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH;
  const launch = () => puppeteer.launch({
    ...(executablePath ? { executablePath } : { channel: 'chrome' }),
    headless: 'new',
    protocolTimeout: 600_000,
    args: process.env.CI ? ['--no-sandbox'] : []
  });
  const failures = [];
  const queue = [...work];

  // A browser each: pages of one browser can share a process, and then run one at a time.
  const next = async (browser) => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const { pkg, entry, name } = job;
      const compiled = await run(process.execPath, [fileURLToPath(import.meta.url), '--compile', pkg, entry], { maxBuffer: 1 << 28 }).catch(error => error);
      if (compiled instanceof Error) {
        failures.push(`${name}\n    does not compile: ${(compiled.stderr || compiled.message).slice(0, 1200)}`);
        continue;
      }
      const css = JSON.parse(compiled.stdout);
      const page = await browser.newPage();
      await page.addScriptTag({ path: path.join(here, 'page.js') });
      const compare = async (a, b, markup) => {
        const results = [];
        for (const width of WIDTHS) {
          results.push(await page.evaluate((x, y, extra, w, html) => window.compare(x, y, extra, w, html), css[a], css[b], css.collapsed, width, markup));
        }
        return results;
      };
      const [fromLess4, settings, fromNested] = [await compare('less4', 'nested'), await compare('less4', 'settings'), await compare('nested', 'collapsed')];
      const markup = LIBRARIES.find(library => library.pkg === pkg).markup?.map(file => readFileSync(path.join(here, 'markup', file), 'utf8')).join('');
      const [onMarkup, settingsOnMarkup] = markup ? [await compare('less4', 'nested', markup), await compare('less4', 'settings', markup)] : [];
      await page.close();
      const count = results => results.map(({ differ }) => differ).join('/');
      console.log(`${name.padEnd(58)} ${String(fromLess4[0].elements).padStart(6)} elements | Less 4: ${count(fromLess4)} | Less 4 settings: ${count(settings)} | nested vs collapsed: ${count(fromNested)}${markup ? ` | markup, ${onMarkup[0].elements} elements: ${count(onMarkup)}, with Less 4 settings: ${count(settingsOnMarkup)}` : ''}`);
      const known = accepted[name] ?? {};
      const measured = {
        fromLess4: merge(fromLess4),
        nestedVsCollapsed: merge(fromNested),
        ...(markup ? { onMarkup: merge(onMarkup), settingsOnMarkup: merge(settingsOnMarkup) } : {})
      };
      if (update) {
        accepted[name] = {
          less4Settings: count(settings),
          imports: css.imports,
          ...Object.fromEntries(Object.entries(measured).map(([key, found]) => [key, record(known[key] ?? {}, found)]))
        };
      }
      const now = accepted[name] ?? {};
      const lines = Object.entries(measured).flatMap(([key, found]) => [
        ...changes(now[key] ?? {}, found).map(line => `${key}, ${line}`),
        ...(now[key]?.[UNEXPLAINED] ? [`${key}, ${Object.keys(now[key][UNEXPLAINED]).length} recorded with no reason`] : [])
      ]);
      if (now.imports !== css.imports) {
        lines.push(`imports, was: ${now.imports}\n      now: ${css.imports}`);
      }
      if (now.less4Settings !== count(settings)) {
        lines.push(`less4Settings, was on ${now.less4Settings} elements, now ${count(settings)}. Among them:`, ...Object.entries(merge(settings)).slice(0, 5).map(([selector, found]) => `  ${selector}: ${found}`));
      }
      if (lines.length > 0) {
        failures.push(`${name}\n    ${lines.slice(0, 40).join('\n    ')}${lines.length > 40 ? `\n    and ${lines.length - 40} more` : ''}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, os.availableParallelism(), work.length) }, async () => {
    const browser = await launch();
    try {
      await next(browser);
    } finally {
      await browser.close();
    }
  }));
  if (update) {
    writeFileSync(acceptedFile, `${JSON.stringify(Object.fromEntries(Object.entries(accepted).sort(([a], [b]) => (a < b ? -1 : 1))), null, 2)}\n`);
  }
  console.log(`install ${((installed - started) / 1000).toFixed(1)}s, compile and compare ${((Date.now() - installed) / 1000).toFixed(1)}s`);
  if (failures.length > 0) {
    console.error(`\nLibraries whose rendering is not what accepted.json records:\n\n${failures.join('\n\n')}`);
    process.exitCode = 1;
  }
}

if (process.argv[2] === '--compile') {
  try {
    const css = await compile(process.argv[3], process.argv[4]);
    process.stdout.write(JSON.stringify(css), () => process.exit(0));
  } catch (error) {
    console.error(`${error.message} ${error.filename ?? ''}`);
    process.exit(1);
  }
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();

  // A closed browser can leave a handle that keeps the process open.
  process.exit();
}
