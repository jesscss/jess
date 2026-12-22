/**
 * An extender of a rule in a `(reference)` sheet takes the rule's declarations, those in an
 * at-rule written in the rule included, as it does from a sheet imported plainly; the
 * sheet's own selectors stay hidden (EXTEND-SEMANTICS §8, §11).
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/** `sheet.less`, the entry that imports it, nested output, flat output, with white space collapsed. */
type Row = [sheet: string, entry: string, nested: string, flat: string];

const groups: Array<[title: string, rows: Row[]]> = [
  ['The declarations an at-rule in the rule holds go to the extender', [
    [
      '.btn { p: 1; @media print { p: 2; } }',
      '@import (reference) "sheet.less"; .link:extend(.btn) {}',
      '.link { p: 1; } @media print { .link { p: 2; } }',
      '.link { p: 1; } @media print { .link { p: 2; } }'
    ],
    [
      '.btn { p: 1; @supports (a: b) { p: 2; } }',
      '@import (reference) "sheet.less"; .link:extend(.btn) {}',
      '.link { p: 1; } @supports (a: b) { .link { p: 2; } }',
      '.link { p: 1; } @supports (a: b) { .link { p: 2; } }'
    ],
    [
      '.btn { p: 1; @layer z { p: 2; } }',
      '@import (reference) "sheet.less"; .link:extend(.btn) {}',
      '.link { p: 1; } @layer z { .link { p: 2; } }',
      '.link { p: 1; } @layer z { .link { p: 2; } }'
    ],
    [
      '.btn { @media print { @supports (a: b) { p: 2; } } }',
      '@import (reference) "sheet.less"; .link:extend(.btn) {}',
      '@media print { @supports (a: b) { .link { p: 2; } } }',
      '@media print { @supports (a: b) { .link { p: 2; } } }'
    ],
    [
      '.btn { p: 1; @starting-style { p: 2; } }',
      '@import (reference) "sheet.less"; .link:extend(.btn) {}',
      '.link { p: 1; @starting-style { p: 2; } }',
      '.link { p: 1; @starting-style { p: 2; } }'
    ],
    [
      '@media print { .btn { p: 1; @supports (a: b) { p: 2; } } }',
      '@import (reference) "sheet.less"; .link:extend(.btn) {}',
      '@media print { .link { p: 1; } @supports (a: b) { .link { p: 2; } } }',
      '@media print { .link { p: 1; } @supports (a: b) { .link { p: 2; } } }'
    ],
    [
      '.mx() { p: 2; } .btn { @media print { .mx(); } }',
      '@import (reference) "sheet.less"; .link:extend(.btn) {}',
      '@media print { .link { p: 2; } }',
      '@media print { .link { p: 2; } }'
    ],
    [
      '.btn { p: 1; @media print { p: 2; } }',
      '@import (reference) "sheet.less"; .m() { &:extend(.btn); } .link { .m(); }',
      '.link { p: 1; } @media print { .link { p: 2; } }',
      '.link { p: 1; } @media print { .link { p: 2; } }'
    ]
  ]],
  ['An exact extender takes no child rule of the at-rule, an `all` one takes them', [
    [
      '.btn { p: 1; @media print { p: 2; .icon { p: 3; } } }',
      '@import (reference) "sheet.less"; .link:extend(.btn) {}',
      '.link { p: 1; } @media print { .link { p: 2; } }',
      '.link { p: 1; } @media print { .link { p: 2; } }'
    ],
    [
      '.btn { p: 1; @media print { p: 2; .icon { p: 3; } } }',
      '@import (reference) "sheet.less"; .link:extend(.btn all) {}',
      '.link { p: 1; } @media print { .link { p: 2; } .link .icon { p: 3; } }',
      '.link { p: 1; } @media print { .link { p: 2; } .link .icon { p: 3; } }'
    ],
    [
      '.btn { p: 1; @media print { p: 2; .icon { p: 3; } } }',
      '@import (reference) "sheet.less"; .link:extend(.btn .icon) {}',
      '@media print { .link { p: 3; } }',
      '@media print { .link { p: 3; } }'
    ]
  ]],
  ['In a sheet imported in a rule', [
    [
      '.btn { p: 1; @media print { p: 2; } }',
      '.card { @import (reference) "sheet.less"; } .link:extend(.card .btn) {}',
      '.link { p: 1; @media print { p: 2; } }',
      '.link { p: 1; } @media print { .link { p: 2; } }'
    ],
    [
      '.btn { p: 1; @supports (a: b) { p: 2; } }',
      '.card { @import (reference) "sheet.less"; } .link:extend(.card .btn) {}',
      '.link { p: 1; @supports (a: b) { p: 2; } }',
      '.link { p: 1; } @supports (a: b) { .link { p: 2; } }'
    ],
    [
      '.btn { p: 1; @layer z { p: 2; } }',
      '.card { @import (reference) "sheet.less"; } .link:extend(.card .btn) {}',
      '.link { p: 1; @layer z { p: 2; } }',
      '.link { p: 1; } @layer z { .link { p: 2; } }'
    ],
    [
      '.btn { p: 1; @media print { p: 2; } }',
      '.card { @import (reference) "sheet.less"; .link:extend(.btn all) {} }',
      '.card { .link { p: 1; @media print { p: 2; } } }',
      '.card .link { p: 1; } @media print { .card .link { p: 2; } }'
    ],
    [
      '.btn { p: 1; @media print { p: 2; .icon { p: 3; } } }',
      '.card { @import (reference) "sheet.less"; } .link:extend(.card .btn) {}',
      '.link { p: 1; @media print { p: 2; } }',
      '.link { p: 1; } @media print { .link { p: 2; } }'
    ],
    [
      '.btn { p: 1; @media print { p: 2; .icon { p: 3; } } }',
      '.card { @import (reference) "sheet.less"; } .link:extend(.btn all) {}',
      '.card { .link { p: 1; @media print { p: 2; .icon { p: 3; } } } }',
      '.card .link { p: 1; } @media print { .card .link { p: 2; } .card .link .icon { p: 3; } }'
    ],
    [
      '@media print { .btn { p: 1; .icon { p: 2; } } }',
      '.card { @import (reference) "sheet.less"; } .link:extend(.card .btn) {}',
      '@media print { .link { p: 1; } }',
      '@media print { .link { p: 1; } }'
    ]
  ]],
  ['What no extender takes stays hidden', [
    [
      '.btn { p: 1; @media print { p: 2; } } .tab { @media print { p: 3; } }',
      '@import (reference) "sheet.less"; .link:extend(.btn) {}',
      '.link { p: 1; } @media print { .link { p: 2; } }',
      '.link { p: 1; } @media print { .link { p: 2; } }'
    ],
    [
      '.btn { p: 1; @media print { p: 2; } }',
      '@import (reference) "sheet.less"; .link:extend(.tab) { p: 4; }',
      '.link { p: 4; }',
      '.link { p: 4; }'
    ],
    [
      '@media print { p: 2; .btn { p: 1; } }',
      '.card { @import (reference) "sheet.less"; p: 4; } .link:extend(.card) {}',
      '.card { p: 4; } .link { p: 4; }',
      '.card, .link { p: 4; }'
    ],
    [
      '.btn { @media print { p: 2; .tab:extend(.btn) {} } }',
      '@import (reference) "sheet.less"; .link:extend(.btn) {}',
      '@media print { .link { p: 2; } }',
      '@media print { .link { p: 2; } }'
    ],
    [
      '.big.btn { p: 1; @media print { p: 2; } }',
      '.card { @import (reference) "sheet.less"; } .link:extend(.btn all) {}',
      '.card { .big.link { p: 1; @media print { p: 2; } } }',
      '.card .big.link { p: 1; } @media print { .card .big.link { p: 2; } }'
    ],
    [
      '.tab, .btn { p: 1; @media print { p: 2; } }',
      '.card { @import (reference) "sheet.less"; } .link:extend(.tab all) {}',
      '.card { .link { p: 1; @media print { p: 2; } } }',
      '.card .link { p: 1; } @media print { .card .link { p: 2; } }'
    ],
    [
      '.btn { p: 1; .big.icon { p: 2; } }',
      '.card { @import (reference) "sheet.less"; } .link:extend(.card .btn) {} .sign:extend(.icon all) {}',
      '.card { .btn { .big.sign { p: 2; } } } .link { p: 1; }',
      '.link { p: 1; } .card .btn .big.sign { p: 2; }'
    ],
    [
      '.btn { p: 1; .icon { p: 2; } }',
      '.card { @import (reference) "sheet.less"; } .link:extend(.card .btn all) {} .tab:extend(.card .btn) {}',
      '.link { p: 1; .icon { p: 2; } } .tab { p: 1; }',
      '.link, .tab { p: 1; } .link .icon { p: 2; }'
    ]
  ]]
];

describe('an extender of a rule in a (reference) sheet', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'jess-extend-reference-'));
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  for (const [title, rows] of groups) {
    describe(title, () => {
      for (const [sheet, entry, nested, flat] of rows) {
        for (const [collapseNesting, expected] of [[false, nested], [true, flat]] as const) {
          it(`${sheet} + ${entry} (collapseNesting: ${String(collapseNesting)})`, async () => {
            writeFileSync(join(dir, 'sheet.less'), sheet);
            writeFileSync(join(dir, 'entry.less'), entry);
            const { css } = await new Compiler({ output: { collapseNesting } }).renderToResult(join(dir, 'entry.less'));
            expect(css.replace(/\s+/gu, ' ').trim()).toBe(expected);
          });
        }
      }
    });
  }
});
