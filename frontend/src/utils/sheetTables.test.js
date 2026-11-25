import test from 'node:test';
import assert from 'node:assert/strict';
import { findTables, guessBranch, headerKey } from './sheetTables.js';

const branches = [{ _id: 'b1', name: 'Koramangala' }, { _id: 'b2', name: 'Whitefield' }, { _id: 'b3', name: 'Indiranagar' }];
const H = ['Name', 'Phone', 'Plan'];

test('one tab per branch: every tab is a table, matched to its branch by the tab name', () => {
  const t = findTables([
    { name: 'Koramangala', rows: [H, ['A', '9000000001', 'Monthly'], ['B', '9000000002', 'Yearly']] },
    { name: 'Whitefield', rows: [H, ['C', '9000000003', 'Monthly']] },
    { name: 'Notes', rows: [['remember to renew']] },
  ], { branches });
  assert.equal(t.length, 2);
  assert.deepEqual(t.map((x) => [x.label, x.branchId, x.rows.length]), [['Koramangala', 'b1', 2], ['Whitefield', 'b2', 1]]);
});

test('tables stacked on one tab, each under its own title', () => {
  const t = findTables([{ name: 'All', rows: [
    ['Koramangala'], H, ['A', '9000000001', 'M'], ['B', '9000000002', 'M'], [],
    ['Whitefield branch'], H, ['C', '9000000003', 'Y'],
  ] }], { branches });
  assert.equal(t.length, 2);
  assert.deepEqual(t.map((x) => [x.title, x.branchId, x.rows.length]), [['Koramangala', 'b1', 2], ['Whitefield branch', 'b2', 1]]);
});

test('a title separated from its table by a blank row', () => {
  const t = findTables([{ name: 'Sheet1', rows: [['Indiranagar'], [], H, ['A', '9000000001', 'M']] }], { branches });
  assert.equal(t.length, 1);
  assert.equal(t[0].branchId, 'b3');
  assert.deepEqual(t[0].headers, H);
});

test('tables side by side, separated by an empty column', () => {
  const t = findTables([{ name: 'Sheet1', rows: [
    ['Koramangala', '', '', '', 'Whitefield', '', ''],
    ['Name', 'Phone', 'Plan', '', 'Name', 'Phone', 'Plan'],
    ['A', '9000000001', 'M', '', 'C', '9000000003', 'Y'],
    ['B', '9000000002', 'M', '', 'D', '9000000004', 'Y'],
  ] }], { branches });
  assert.equal(t.length, 2);
  assert.deepEqual(t.map((x) => [x.title, x.branchId, x.rows.map((r) => r[0])]), [['Koramangala', 'b1', ['A', 'B']], ['Whitefield', 'b2', ['C', 'D']]]);
});

test('one table with a Branch column splits into one table per branch', () => {
  const t = findTables([{ name: 'Members', rows: [
    ['Name', 'Phone', 'Branch'],
    ['A', '9000000001', 'Koramangala'], ['B', '9000000002', 'Whitefield'], ['C', '9000000003', 'koramangala'],
  ] }], { branches });
  assert.equal(t.length, 2);
  assert.deepEqual(t.map((x) => [x.branchId, x.rows.length]), [['b1', 2], ['b2', 1]]);
});

test('a column of areas that are not branch names is just data', () => {
  const t = findTables([{ name: 'Members', rows: [['Name', 'Phone', 'Location'], ['A', '9000000001', 'JP Nagar'], ['B', '9000000002', 'HSR']] }], { branches });
  assert.equal(t.length, 1);
  assert.equal(t[0].rows.length, 2);
});

test('title rows above the header, blank rows inside, repeated headers and totals are tidied', () => {
  const t = findTables([{ name: 'Koramangala', rows: [
    ['GYM MEMBERS 2026'], ['Name', 'Phone', 'Plan'],
    ['A', '9000000001', 'M'], [], ['Name', 'Phone', 'Plan'], ['B', '9000000002', 'M'], ['Total', '', ''],
  ] }], { branches });
  assert.equal(t.length, 1);
  assert.deepEqual(t[0].rows.map((r) => r[0]), ['A', 'B']);
  assert.equal(t[0].skipped, 2);
});

test('a single branch needs no choosing, several unclear ones are left for the owner', () => {
  const one = findTables([{ name: 'Whatever', rows: [H, ['A', '9000000001', 'M']] }], { branches: [branches[0]] });
  assert.equal(one[0].branchId, 'b1');
  const many = findTables([{ name: 'Sheet1', rows: [H, ['A', '9000000001', 'M']] }], { branches });
  assert.equal(many[0].branchId, '');
  assert.equal(guessBranch({ title: 'Sheet1', sheet: 'Sheet1', label: 'Sheet1' }, branches), '');
});

test('an empty or unreadable sheet gives no tables, and nothing throws', () => {
  assert.deepEqual(findTables([{ name: 'Empty', rows: [] }, { name: 'Junk', rows: [['x']] }], { branches }), []);
});

test('tables with the same columns share a signature', () => {
  assert.equal(headerKey(['Name ', 'PHONE']), headerKey(['name', 'Phone']));
  assert.notEqual(headerKey(['Name', 'Phone']), headerKey(['Name', 'Mobile']));
});
