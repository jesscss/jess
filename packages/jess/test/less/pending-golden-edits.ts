/*
 * A golden known to lag a fix, with the exact edit the owner has been asked to make,
 * each citing the ruling that decides it. The fixture keeps its full byte gate against
 * the edited golden. Each `from` must occur exactly once in the golden, so the entry
 * fails — and must be removed — once the owner applies the edit. Every test that reads
 * a Less fixture's golden (`all-less.test.ts`, `extend-exact-oracle.test.ts`,
 * `strict-units.test.ts`, `operations-placement.test.ts`, `sourcemaps.test.ts`) applies these same edits.
 *
 * An edit no ruling decides yet is NOT applied: the harness would assert it as if the
 * owner had accepted it. Such an edit is listed here, in a comment, and its fixture is
 * an expected failure in `all-less.test.ts` until the owner decides. Awaiting the owner:
 * none.
 */
const pendingGoldenEdits = new Map<string, ReadonlyArray<readonly [from: string, to: string]>>([
  /* Ledger O3 (owner 2027-01-01: "improve `compress`"): `rgba()` is written as its hex when that is shorter. */
  ['tests-config/compression/compression.less', [
    ['color3:rgba(255,238,170,.1);', 'color3:#ffeeaa1a;']
  ]],

  /* Ledger P35 (owner 2027-01-01: "If parens-division is on, then we don't divide, but it implies other math expressions are calculated"). */
  ['tests-config/math-parens-division/parens.less', [
    ['border-radius-keep: 4px * 2 / 4 + 3px;', 'border-radius-keep: 8px / 7px;']
  ]],

  /* Owner 2026-12-30: "let's see if opting into various Less v5 settings can get us compatible behavior": `loose` keeps the unit of `2em/1em`. */
  ['tests-config/units/loose/loose.less', [
    ['  t1: 22;\n  t2: 22;\n  t3: 2;\n', '  t1: 22em;\n  t2: 22em;\n  t3: 2em;\n']
  ]],

  /* Ledger J13 (owner 2026-12-30: "Less v5, collapsed, should be .disabled:is(.select .box)"): what is written before a `&` stays first. */
  ['tests-unit/selectors/selectors.less', [
    ['.foo .bar.qux,\n.foo .baz.qux {', '.qux:is(.foo .bar, .foo .baz) {'],
    ['.foo:not(.only-nested .level2.tst:hover)', '.foo:not(.tst:is(.only-nested .level2):hover)'],
    ['.first-level .second-level.active,', '.active:is(.first-level .second-level),']
  ]],
  ['tests-unit/extend-nest/extend-nest.less', [
    [
      '.amp-test-c :is(.amp-test-a, .amp-test-b).amp-test-d:is(.amp-test-a, .amp-test-b).amp-test-e.amp-test-f +',
      '.amp-test-f:is(.amp-test-c :is(.amp-test-a, .amp-test-b).amp-test-d:is(.amp-test-a, .amp-test-b).amp-test-e) +'
    ]
  ]],

  /* Owner 2026-12-30: "the goal is that "collapsed" matches exactly like un-collapsed would": the children of an extended rule weigh as they do nested. */
  ['tests-unit/container/container.less', [
    ['.widget.discoverresults .cite .wdr-authors,\n  .widget.repositoriesresults .cite .wdr-authors {', ':is(.widget.discoverresults, .widget.repositoriesresults) .cite .wdr-authors {']
  ]],
  ['tests-config/3rd-party/bootstrap4.less', [
    ['.bs-tooltip-top .arrow::before,\n.bs-tooltip-auto[x-placement^="top"] .arrow::before {', ':is(.bs-tooltip-top .arrow, .bs-tooltip-auto[x-placement^="top"] .arrow)::before {'],
    ['.bs-tooltip-right .arrow::before,\n.bs-tooltip-auto[x-placement^="right"] .arrow::before {', ':is(.bs-tooltip-right .arrow, .bs-tooltip-auto[x-placement^="right"] .arrow)::before {'],
    ['.bs-tooltip-bottom .arrow::before,\n.bs-tooltip-auto[x-placement^="bottom"] .arrow::before {', ':is(.bs-tooltip-bottom .arrow, .bs-tooltip-auto[x-placement^="bottom"] .arrow)::before {'],
    ['.bs-tooltip-left .arrow::before,\n.bs-tooltip-auto[x-placement^="left"] .arrow::before {', ':is(.bs-tooltip-left .arrow, .bs-tooltip-auto[x-placement^="left"] .arrow)::before {'],
    ['  .carousel-fade .carousel-item-next,\n  .carousel-fade .carousel-item-prev,\n  .carousel-fade .carousel-item.active,\n  .carousel-fade .active.carousel-item-left,\n  .carousel-fade .active.carousel-item-prev {', '  .carousel-fade :is(.carousel-item-next, .carousel-item-prev),\n  .carousel-fade :is(.carousel-item.active, .active.carousel-item-left, .active.carousel-item-prev) {']
  ]],

  /* Ledger O9: a root `& { … }` that holds only rules scopes names and writes no `&` block. */
  ['tests-config/namespacing/namespacing-7.less', [
    ['& {\n  .output {\n    a: b;\n  }\n}\n& {\n  .output-2 {\n    c: d;\n  }\n}\n& {\n  .dr {\n    a: b;\n  }\n}\n& {\n  .dr-2 {\n    c: d;\n  }\n}\n', '.output {\n  a: b;\n}\n.output-2 {\n  c: d;\n}\n.dr {\n  a: b;\n}\n.dr-2 {\n  c: d;\n}\n']
  ]],

  /* Ledger V18 (owner 2026-12-30): a value whose unit CSS does not have is written as its number. */
  ['tests-config/units/no-strict/no-strict.less', [
    ['t4: calc(2em / 1px + 20);', 't4: 22em;'],
    ['t5: calc(20 + 2em / 1px);', 't5: 22em;'],
    ['t6: calc(2em / 1px);', 't6: 2em;'],
    ['t7: calc(2em * 1em + 20);', 't7: 22em;'],
    ['t8: calc(20 + 2em * 1em);', 't8: 22em;'],
    ['t9: calc(2em * 1em);', 't9: 2em;'],
    ['t10: calc(2em * 1px + 20);', 't10: 22em;'],
    ['t11: calc(20 + 2em * 1px);', 't11: 22em;'],
    ['t12: calc(2em * 1px);', 't12: 2em;']
  ]],
  ['tests-unit/operations/operations-advanced.less', [
    ['result: calc(15px * 10px);', 'result: 150px;']
  ]],
  ['tests-unit/variables/variable-advanced.less', [
    ['invalid-units: calc(1px * 1px);', 'invalid-units: 1px;'],
    ['div-px-1: calc(14px / 1.4em);', 'div-px-1: 10px;'],
    ['div-px-2: calc(14px / 1.4em / 10cm);', 'div-px-2: 1px;'],
    ['mul-px-1: calc(14px * 1.4em);', 'mul-px-1: 19.6px;'],
    ['mul-em-1: calc(1.4em * 14px);', 'mul-em-1: 19.6em;'],
    ['mul-em-2: calc(1.4em * 14px * 10cm);', 'mul-em-2: 196em;'],
    ['mul-cm-1: calc(10cm * 1.4em * 14px);', 'mul-cm-1: 196cm;'],
    ['mul-px-2: calc(14px * 10cm);', 'mul-px-2: 140px;'],
    ['mul-px-3: calc(14px * 10cm);', 'mul-px-3: 140px;']
  ]]
]);

export function applyPendingGoldenEdits(file: string, golden: string): string {
  let edited = golden;
  for (const [from, to] of pendingGoldenEdits.get(file) ?? []) {
    const at = edited.indexOf(from);
    if (at === -1 || edited.indexOf(from, at + 1) !== -1) {
      throw new Error(`${file}: the pending golden edit no longer applies; remove its pendingGoldenEdits entry`);
    }
    edited = edited.slice(0, at) + to + edited.slice(at + from.length);
  }
  return edited;
}
