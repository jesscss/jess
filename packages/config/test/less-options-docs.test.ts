import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { knownSettings } from '../src/known-settings.js';

/* The option tables of the Less options page: `| \`lessc --flag\` | \`{ option: value }\` |`. */
const PAGE = readFileSync(new URL('../../docs/docs-content/docs/less/usage/less-options.md', import.meta.url), 'utf8');
const rows = PAGE.split('\n').filter(line => line.startsWith('| `lessc '));

describe('Less options page', () => {
  it('lists no `--relative-urls` flag, which lessc does not accept', () => {
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter(row => row.includes('--relative-urls'))).toEqual([]);
  });

  it('names only real `sourceMap` options', () => {
    const named = rows.flatMap(row => row.match(/(?<=sourceMap: \{ )\w+/) ?? []);
    expect(named.length).toBeGreaterThan(0);
    const sourceMap = Object.fromEntries(named.map(name => [name, true]));
    expect(knownSettings({ output: { sourceMap } }).output?.sourceMap).toEqual(sourceMap);
  });
});
