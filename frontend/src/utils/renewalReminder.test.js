import test from 'node:test';
import assert from 'node:assert/strict';
import { needsReminder, renewalMessage } from './renewalReminder.js';

const NOW = new Date('2026-11-27T10:00:00Z').getTime();
const day = 86400000;

test('reminds members whose plan ends within a week, or already ended', () => {
  assert.equal(needsReminder({ membershipEnd: new Date(NOW + 3 * day) }, 7, NOW), true);
  assert.equal(needsReminder({ membershipEnd: new Date(NOW - 20 * day) }, 7, NOW), true);
  assert.equal(needsReminder({ membershipEnd: new Date(NOW + 7 * day) }, 7, NOW), true);
  assert.equal(needsReminder({ membershipEnd: new Date(NOW + 8 * day) }, 7, NOW), false);
});

test('never reminds a member with no end date, a bad date, or who is deactivated', () => {
  assert.equal(needsReminder({}, 7, NOW), false);
  assert.equal(needsReminder({ membershipEnd: 'not a date' }, 7, NOW), false);
  assert.equal(needsReminder({ membershipEnd: new Date(NOW - day), isActive: false }, 7, NOW), false);
  assert.equal(needsReminder(null, 7, NOW), false);
});

test('the message uses the first name, the gym, and says ends or ended', () => {
  const soon = renewalMessage({ name: 'Priya Nair', gym: 'Iron Gym', planName: 'Monthly', endsOn: new Date(NOW + 2 * day) }, NOW);
  assert.match(soon, /^Hi Priya, this is Iron Gym\. Your Monthly membership ends on /);
  const late = renewalMessage({ name: 'Arjun', gym: 'Iron Gym', endsOn: new Date(NOW - 2 * day) }, NOW);
  assert.match(late, /Your membership ended on /);
  assert.match(renewalMessage({ name: '', gym: '' }, NOW), /^Hi there, this is your gym\. Your membership needs renewing\./);
});
