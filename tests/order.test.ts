import test from 'node:test';
import assert from 'node:assert/strict';
import { reorder } from '../lib/model';

test('reorders without mutating the input', () => {
  const ids = ['a', 'b', 'c'];
  assert.deepEqual(reorder(ids, 'a', 2), ['b', 'c', 'a']);
  assert.deepEqual(reorder(ids, 'c', 0), ['c', 'a', 'b']);
  assert.deepEqual(ids, ['a', 'b', 'c']);
});

test('inserts into an empty column and clamps out-of-range positions', () => {
  assert.deepEqual(reorder([], 'a', 0), ['a']);
  assert.deepEqual(reorder(['a', 'b'], 'c', 20), ['a', 'b', 'c']);
  assert.deepEqual(reorder(['a', 'b'], 'c', -5), ['c', 'a', 'b']);
});
