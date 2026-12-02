import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLoadError } from './loadError.js';

test('recognises a page that could not be fetched, however the browser words it', () => {
  for (const message of [
    'Failed to fetch dynamically imported module: https://x.test/assets/Members-abc.js',
    'error loading dynamically imported module: https://x.test/assets/Members-abc.js',
    'Importing a module script failed.',
    'Unable to preload CSS for /assets/Members-abc.css',
  ]) assert.equal(isLoadError(new TypeError(message)), true, message);
});

test('leaves ordinary faults alone, so they are still reported', () => {
  assert.equal(isLoadError(new TypeError("Cannot read properties of undefined (reading 'name')")), false);
  assert.equal(isLoadError(null), false);
});
