import assert from 'node:assert/strict';
import { test } from 'node:test';

import { changes, importsOf, lateImports, merge, record, rulesOf } from '../library-check/check.mjs';

const recorded = { 'a known cause': { '.a': 'color: red -> blue' } };

test('a recorded difference passes', () => {
  assert.deepEqual(changes(recorded, { '.a': 'color: red -> blue' }), []);
});

test('a new, a changed and a vanished difference each fail, with the selector and the values', () => {
  assert.deepEqual(changes(recorded, { '.a': 'color: red -> blue', '.b': 'top: 1px -> 2px' }), ['new: .b\n      top: 1px -> 2px']);
  assert.deepEqual(changes(recorded, { '.a': 'color: red -> green' }), ['changed: .a\n      was color: red -> blue\n      now color: red -> green']);
  assert.deepEqual(changes(recorded, {}), ['gone: .a\n      was color: red -> blue']);
});

test('an update keeps each reason and asks for one where there is none', () => {
  assert.deepEqual(record(recorded, { '.b': 'top: 1px -> 2px', '.a': 'color: red -> green' }), {
    'a known cause': { '.a': 'color: red -> green' },
    'TODO: say why': { '.b': 'top: 1px -> 2px' }
  });
});

test('a difference in some views only says which', () => {
  assert.deepEqual(merge([{ by: { '.a': ['x: 1 -> 2'], '.b': ['y: 1 -> 2'] }, lost: [] }, { by: { '.a': ['x: 1 -> 2'] }, lost: ['@keyframes k { }'] }, { by: { '.a': ['x: 1 -> 2'], '.b': ['y: 1 -> 2'] }, lost: [] }]), {
    '.a': 'x: 1 -> 2',
    '.b': 'at 1280, 800: y: 1 -> 2',
    '@keyframes k { }': 'at 375: missing'
  });
});

test('a CSS import after a rule is reported, one before every rule is not', () => {
  assert.deepEqual(lateImports('@import url(a.css);@media print{.a{b:c}}.a{b:c}@import url(b.css);'), ['@import url(b.css);']);
  assert.deepEqual(lateImports('@import url(a.css);.a{b:c}'), []);
});

test('every top-level CSS import is listed, written the same way whatever its quotes', () => {
  assert.deepEqual(importsOf('@import url("a.css") print;.a{b:c}'), importsOf('@import url(a.css) print;'));
  assert.deepEqual(importsOf('.a{b:c}'), []);
});

test('a rule that holds only a comment is not counted', () => {
  assert.deepEqual(rulesOf('.s { /* c */ } @media print { .a, .b { c: d; } }'), [{ header: '.a,.b', body: '{c:d}' }]);
});
