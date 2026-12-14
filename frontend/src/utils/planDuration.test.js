import test from 'node:test';
import assert from 'node:assert/strict';
import { addPlanMonths, planLengthLabel, planTermPhrase, customLengthText } from './planDuration.js';
import { receiptRows } from './receipt.js';

const custom = (durationCount, durationPeriod) => ({ durationUnit: 'custom', durationCount, durationPeriod });

test('the ready-made lengths keep their labels and end dates', () => {
  assert.equal(planLengthLabel({ durationUnit: 'monthly' }), 'Monthly');
  assert.equal(planLengthLabel('half_yearly'), 'Half-yearly');
  assert.equal(addPlanMonths('2026-01-15', 'quarterly'), '2026-04-15');
  assert.equal(addPlanMonths('2026-10-31', { durationUnit: 'monthly' }), '2026-11-30');
  assert.equal(addPlanMonths('2028-02-29', 'yearly'), '2029-02-28');
});

test('custom lengths are labelled in plain words, singular when it is one', () => {
  assert.equal(planLengthLabel(custom(7, 'days')), '7 days');
  assert.equal(planLengthLabel(custom(1, 'days')), '1 day');
  assert.equal(planLengthLabel(custom(6, 'weeks')), '6 weeks');
  assert.equal(planLengthLabel(custom(1, 'months')), '1 month');
  assert.equal(planLengthLabel(custom(18, 'months')), '18 months');
  assert.equal(customLengthText({ durationUnit: 'monthly' }), null);
});

test('custom days and weeks are plain calendar days, months clamp like the ready-made ones', () => {
  assert.equal(addPlanMonths('2026-01-25', custom(10, 'days')), '2026-02-04');
  assert.equal(addPlanMonths('2026-12-28', custom(10, 'days')), '2027-01-07');
  assert.equal(addPlanMonths('2028-02-20', custom(2, 'weeks')), '2028-03-05');
  assert.equal(addPlanMonths('2026-01-15', custom(18, 'months')), '2027-07-15');
  assert.equal(addPlanMonths('2026-11-30', custom(3, 'months')), '2027-02-28');
  assert.equal(addPlanMonths('2026-01-31', custom(1, 'months')), addPlanMonths('2026-01-31', 'monthly'));
});

test('the sentence on the renew screen', () => {
  assert.equal(planTermPhrase({ durationUnit: 'half_yearly' }), 'for one half yearly term');
  assert.equal(planTermPhrase(custom(30, 'days')), 'for 30 days');
});

test('receipts show a custom length, and still show a ready-made one', () => {
  const base = { member: { name: 'A', memberCode: 'M1', phone: '1' }, planName: 'Gold', period: null, invoiceNumber: 'I1', paidAt: '2026-01-01' };
  const plan = (rows) => rows.find(([k]) => k === 'Plan')[1];
  assert.equal(plan(receiptRows({ ...base, planDuration: custom(7, 'days') })), 'Gold (7 days)');
  assert.equal(plan(receiptRows({ ...base, planDuration: { durationUnit: 'quarterly' } })), 'Gold (3 months)');
  assert.equal(plan(receiptRows({ ...base, planDuration: 'yearly' })), 'Gold (12 months)');
  assert.equal(plan(receiptRows({ ...base })), 'Gold');
});
