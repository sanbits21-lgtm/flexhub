import test from 'node:test';
import assert from 'node:assert/strict';
import { autoMapTargets, buildRow, normalizeDate, toPayload } from './bulkImport.js';

test('typed dates are read day first, and impossible ones are refused', () => {
  assert.equal(normalizeDate('05/06/2026'), '2026-06-05');
  assert.equal(normalizeDate('13/05/2026'), '2026-05-13');
  assert.equal(normalizeDate('5-6-26'), '2026-06-05');
  assert.equal(normalizeDate('05.06.2026'), '2026-06-05');
  assert.equal(normalizeDate('2026-01-31'), '2026-01-31');
  assert.equal(normalizeDate('31/02/2026'), undefined);
  assert.equal(normalizeDate('2026-13-01'), undefined);
  assert.equal(normalizeDate('soon'), undefined);
  assert.equal(normalizeDate('2026'), undefined);
  assert.equal(normalizeDate(''), undefined);
});

test('a date that names its month is understood', () => {
  assert.equal(normalizeDate('5 Jan 2027'), '2027-01-05');
});

test('an Expiry column is matched, and a plan-expiry header is not taken for the plan name', () => {
  const t = autoMapTargets(['Name', 'Mobile', 'Plan', 'Plan Expiry', 'Join Date']);
  assert.deepEqual(t, ['name', 'phone', 'membershipPlanName', 'membershipEnd', 'membershipStart']);
  assert.equal(autoMapTargets(['Name', 'Phone', 'Expiry Date'])[2], 'membershipEnd');
  assert.equal(autoMapTargets(['Name', 'Phone', 'Valid Till'])[2], 'membershipEnd');
});

test('a row carries its own expiry date, and an unreadable date is flagged, never replaced', () => {
  const targets = ['name', 'phone', 'membershipStart', 'membershipEnd'];
  const opts = { plans: [], batchPlanId: '', fields: [], planMap: {} };
  const ok = buildRow(['A', '9876543210', '01/01/2026', '31/03/2026'], targets, opts);
  assert.equal(ok.membershipStart, '2026-01-01');
  assert.equal(ok.membershipEnd, '2026-03-31');
  assert.equal(ok.dateProblem, undefined);
  const bad = buildRow(['B', '9876543211', '', '31/02/2026'], targets, opts);
  assert.equal(bad.membershipEnd, undefined);
  assert.equal(bad.dateProblem, 'Expiry Date');
  assert.equal(toPayload(bad).dateProblem, 'Expiry Date'); // the server refuses the row and says why
});

import { BUILTIN_FIELDS, sampleSheetData } from './bulkImport.js';

test('the sample sheet has a column for every built-in field plus the gym fields, each recognised on upload, with readable rows', () => {
  const fields = [{ key: 'bloodGroup', label: 'Blood group', type: 'text' }];
  const plans = [{ _id: 'p1', name: 'Monthly', durationUnit: 'month', price: 1000 }];
  const { header, rows } = sampleSheetData({ plans, fields, today: new Date('2030-05-10T12:00:00Z') });
  const targets = autoMapTargets(header, fields);
  assert.deepEqual(targets.filter((t) => !t.startsWith('cf:')).sort(), BUILTIN_FIELDS.map((f) => f.key).sort());
  assert.ok(targets.includes('cf:bloodGroup'));
  for (const raw of rows) {
    assert.equal(raw.length, header.length);
    const row = buildRow(raw, targets, { plans, fields, planMap: {} });
    assert.equal(row.dateProblem, undefined);
    assert.ok(row.name && row.phone);
    if (row.membershipStart && row.membershipEnd) assert.ok(row.membershipEnd > row.membershipStart);
  }
});
