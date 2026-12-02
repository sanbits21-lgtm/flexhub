import test from 'node:test';
import assert from 'node:assert/strict';
import { renewalNudge } from './renewalNudge.js';

// Local dates, so the test means the same in every time zone.
const NOW = new Date(2026, 10, 27, 10, 0).getTime();
const on = (days, hour = 12) => new Date(2026, 10, 27 + days, hour, 0).toISOString();
const text = (end, status = 'active') => renewalNudge({ end, status }, NOW)?.text ?? null;

test('offers renewing in the app when the gym takes payments there', () => {
  const soon = new Date(NOW + 3 * 86400000);
  assert.match(renewalNudge({ end: soon, status: 'active' }, NOW, { inApp: true }).text, /Tap to renew/);
  assert.match(renewalNudge({ end: soon, status: 'active' }, NOW).text, /front desk/);
});

test('nothing to say while the plan has more than 7 days left', () => {
  assert.equal(text(on(8)), null);
  assert.equal(text(on(30)), null);
});

test('reminds from 7 days out, counting down day by day', () => {
  assert.match(text(on(7)), /ends in 7 days \(/);
  assert.match(text(on(3)), /ends in 3 days/);
  assert.match(text(on(2)), /ends in 2 days/);
  assert.match(text(on(1)), /ends tomorrow/);
  assert.match(text(on(1, 23)), /ends tomorrow/);
});

test('a plan that ends later today says today, and one that ended earlier today has ended', () => {
  assert.match(text(on(0, 22)), /ends today/);
  assert.match(text(on(0, 8)), /ended on/);
});

test('tells an expired member their plan has ended, by status or by date', () => {
  assert.match(text(on(-3)), /ended on/);
  assert.match(text(on(-40), 'expired'), /ended on/);
  assert.match(text(on(5), 'expired'), /ended on/); // the gym marked it ended
});

test('says nothing without a plan, with a bad date, or when the plan is frozen or cancelled', () => {
  assert.equal(renewalNudge({}, NOW), null);
  assert.equal(renewalNudge(undefined, NOW), null);
  assert.equal(text('garbage'), null);
  assert.equal(text(on(2), 'frozen'), null);
  assert.equal(text(on(-2), 'cancelled'), null);
});
