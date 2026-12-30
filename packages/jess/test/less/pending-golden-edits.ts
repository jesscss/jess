/*
 * A golden known to lag a fix, with the exact edit the owner has been asked to make,
 * each citing the ruling that decides it. The fixture keeps its full byte gate against
 * the edited golden. Each `from` must occur exactly once in the golden, so the entry
 * fails — and must be removed — once the owner applies the edit. Every test that reads
 * a Less fixture's golden (`all-less.test.ts`, `extend-exact-oracle.test.ts`,
 * `strict-units.test.ts`, `operations-placement.test.ts`) applies these same edits.
 *
 * An edit no ruling decides yet is NOT applied: the harness would assert it as if the
 * owner had accepted it. Such an edit is listed here, in a comment, and its fixture is
 * an expected failure in `all-less.test.ts` until the owner decides. Awaiting the owner:
 * none.
 */
const pendingGoldenEdits = new Map<string, ReadonlyArray<readonly [from: string, to: string]>>([
  /* Ledger J13 (owner 2026-12-30: "Less v5, collapsed, should be .disabled:is(.select .box)"): what is written before a `&` stays first. */
  ['tests-unit/selectors/selectors.less', [
    ['.foo .bar.qux,\n.foo .baz.qux {', '.qux:is(.foo .bar),\n.qux:is(.foo .baz) {'],
    ['.foo:not(.only-nested .level2.tst:hover)', '.foo:not(.tst:is(.only-nested .level2):hover)'],
    ['.first-level .second-level.active,', '.active:is(.first-level .second-level),']
  ]],
  ['tests-unit/extend-nest/extend-nest.less', [
    [
      '.amp-test-c :is(.amp-test-a, .amp-test-b).amp-test-d:is(.amp-test-a, .amp-test-b).amp-test-e.amp-test-f +',
      '.amp-test-f:is(.amp-test-c :is(.amp-test-a, .amp-test-b).amp-test-d:is(.amp-test-a, .amp-test-b).amp-test-e) +'
    ]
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
