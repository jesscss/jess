/* Every address that lesscss.org had before must still lead to a section that exists. Run after a build. */
import fs from 'node:fs';
import path from 'node:path';

const site = path.join(import.meta.dirname, 'build');
const moved = ['features', 'functions', 'usage', 'tools', 'about'].flatMap((page) => {
  const source = fs.readFileSync(path.join(site, page, 'index.html'), 'utf8');
  const sections = JSON.parse(/const moved = (\{[\s\S]*?\});/.exec(source)[1]);
  return [...Object.entries(sections).map(([id, to]) => [`/${page}/#${id}`, to]), [`/${page}/`, /\?\? '([^']+)'/.exec(source)[1]]];
});
const home = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'src/old-home-links.json'), 'utf8'));
moved.push(...Object.entries(home).map(([id, to]) => [`/#${id}`, to]));

const broken = moved.filter(([, to]) => {
  const [page, id] = to.split('#');
  const file = [`${page}.html`, path.join(page, 'index.html')].map(name => path.join(site, name)).find(name => fs.existsSync(name));
  return file === undefined || (id !== undefined && !new RegExp(`\\sid="?${RegExp.escape(id)}["\\s>]`).test(fs.readFileSync(file, 'utf8')));
});
for (const [from, to] of broken) {
  console.error(`${from} leads to ${to}, which does not exist`);
}
console.log(`${moved.length - broken.length} of ${moved.length} old addresses work`);
process.exitCode = broken.length > 0 ? 1 : 0;
