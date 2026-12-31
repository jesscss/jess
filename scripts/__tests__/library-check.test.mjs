import assert from 'node:assert/strict';
import { test } from 'node:test';

import { changes, merge, record } from '../library-check/check.mjs';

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

test('a difference at one width only says which', () => {
  assert.deepEqual(merge([{ by: { '.a': ['x: 1 -> 2'], '.b': ['y: 1 -> 2'] }, lost: [] }, { by: { '.a': ['x: 1 -> 2'] }, lost: ['@keyframes k { }'] }]), {
    '.a': 'x: 1 -> 2',
    '.b': 'at 1280px y: 1 -> 2',
    '@keyframes k { }': 'at 375px missing'
  });
});
