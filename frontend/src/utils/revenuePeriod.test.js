import test from 'node:test';
import assert from 'node:assert/strict';
import { periodText, shiftDate } from './revenuePeriod.js';

test('steps by a day, a week or a month', () => {
  assert.equal(shiftDate('day', '2026-12-01', -1), '2026-11-30');
  assert.equal(shiftDate('week', '2026-12-31', 1), '2027-01-07');
  assert.equal(shiftDate('month', '2026-01-31', 1), '2026-02-01'); // never skips a short month
  assert.equal(shiftDate('month', '2026-01-15', -1), '2025-12-01');
});

test('names the period', () => {
  assert.equal(periodText({ view: 'month', from: '2026-11-01', to: '2026-11-30' }), 'November 2026');
  assert.match(periodText({ view: 'week', from: '2026-11-23', to: '2026-11-29' }), /^23 Nov to 29 Nov,? 2026$/);
  assert.match(periodText({ view: 'day', from: '2026-11-29', to: '2026-11-29' }), /29 Nov,? 2026/);
});
