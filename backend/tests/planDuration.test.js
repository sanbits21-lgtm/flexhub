const { addPlanDuration, durationProblem } = require('../utils/planDuration');

// Local-time dates, matching how the helper (and the app) reason about calendar days.
const d = (y, m, day, h = 10) => new Date(y, m - 1, day, h, 30);
const ymd = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()];

describe('addPlanDuration', () => {
  it('keeps the same day of month when it exists', () => {
    expect(ymd(addPlanDuration(d(2026, 1, 15), 'monthly'))).toEqual([2026, 2, 15]);
    expect(ymd(addPlanDuration(d(2026, 1, 15), 'quarterly'))).toEqual([2026, 4, 15]);
    expect(ymd(addPlanDuration(d(2026, 1, 15), 'half_yearly'))).toEqual([2026, 7, 15]);
    expect(ymd(addPlanDuration(d(2026, 1, 15), 'yearly'))).toEqual([2027, 1, 15]);
  });

  it('clamps to the last day instead of rolling into the next month', () => {
    expect(ymd(addPlanDuration(d(2026, 10, 31), 'monthly'))).toEqual([2026, 11, 30]);
    expect(ymd(addPlanDuration(d(2026, 1, 31), 'monthly'))).toEqual([2026, 2, 28]);
    expect(ymd(addPlanDuration(d(2028, 1, 31), 'monthly'))).toEqual([2028, 2, 29]); // leap year
    expect(ymd(addPlanDuration(d(2026, 8, 31), 'quarterly'))).toEqual([2026, 11, 30]);
    expect(ymd(addPlanDuration(d(2026, 8, 31), 'half_yearly'))).toEqual([2027, 2, 28]);
    expect(ymd(addPlanDuration(d(2028, 2, 29), 'yearly'))).toEqual([2029, 2, 28]);
  });

  it('crosses year boundaries', () => {
    expect(ymd(addPlanDuration(d(2026, 12, 31), 'monthly'))).toEqual([2027, 1, 31]);
    expect(ymd(addPlanDuration(d(2026, 11, 30), 'quarterly'))).toEqual([2027, 2, 28]);
  });

  it('keeps the time of day and does not mutate its input', () => {
    const start = d(2026, 10, 31, 17);
    const before = start.getTime();
    const end = addPlanDuration(start, 'monthly');
    expect([end.getHours(), end.getMinutes()]).toEqual([17, 30]);
    expect(start.getTime()).toBe(before);
  });
});

describe('custom plan lengths', () => {
  const custom = (durationCount, durationPeriod) => ({ durationUnit: 'custom', durationCount, durationPeriod });

  it('adds days and weeks as plain calendar days, across month and year ends', () => {
    expect(ymd(addPlanDuration(d(2026, 1, 15), custom(7, 'days')))).toEqual([2026, 1, 22]);
    expect(ymd(addPlanDuration(d(2026, 1, 25), custom(10, 'days')))).toEqual([2026, 2, 4]);
    expect(ymd(addPlanDuration(d(2026, 12, 28), custom(10, 'days')))).toEqual([2027, 1, 7]);
    expect(ymd(addPlanDuration(d(2026, 2, 20), custom(2, 'weeks')))).toEqual([2026, 3, 6]);
    expect(ymd(addPlanDuration(d(2028, 2, 20), custom(2, 'weeks')))).toEqual([2028, 3, 5]); // leap year
    expect(ymd(addPlanDuration(d(2026, 3, 1), custom(365, 'days')))).toEqual([2027, 3, 1]);
  });

  it('adds custom months with the same clamping as the ready-made lengths', () => {
    expect(ymd(addPlanDuration(d(2026, 1, 15), custom(18, 'months')))).toEqual([2027, 7, 15]);
    expect(ymd(addPlanDuration(d(2026, 1, 31), custom(2, 'months')))).toEqual([2026, 3, 31]);
    expect(ymd(addPlanDuration(d(2026, 8, 31), custom(9, 'months')))).toEqual([2027, 5, 31]);
    expect(ymd(addPlanDuration(d(2026, 11, 30), custom(3, 'months')))).toEqual([2027, 2, 28]);
    expect(ymd(addPlanDuration(d(2026, 1, 15), custom(1, 'months')))).toEqual(ymd(addPlanDuration(d(2026, 1, 15), 'monthly')));
  });

  it('keeps the time of day, does not mutate its input, and a bare unit name still works', () => {
    const start = d(2026, 10, 31, 17);
    const before = start.getTime();
    const end = addPlanDuration(start, custom(3, 'days'));
    expect([end.getHours(), end.getMinutes()]).toEqual([17, 30]);
    expect(start.getTime()).toBe(before);
    expect(ymd(addPlanDuration(d(2026, 1, 15), 'quarterly'))).toEqual([2026, 4, 15]);
    expect(ymd(addPlanDuration(d(2026, 1, 15), { durationUnit: 'quarterly' }))).toEqual([2026, 4, 15]);
  });
});

describe('durationProblem', () => {
  it('accepts the ready-made lengths and sensible custom ones', () => {
    for (const durationUnit of ['monthly', 'quarterly', 'half_yearly', 'yearly']) expect(durationProblem({ durationUnit })).toBeNull();
    expect(durationProblem({ durationUnit: 'custom', durationCount: 1, durationPeriod: 'days' })).toBeNull();
    expect(durationProblem({ durationUnit: 'custom', durationCount: '45', durationPeriod: 'days' })).toBeNull();
    expect(durationProblem({ durationUnit: 'custom', durationCount: 120, durationPeriod: 'months' })).toBeNull();
  });
  it('refuses anything else, in plain words', () => {
    expect(durationProblem({})).toMatch(/plan length/);
    expect(durationProblem({ durationUnit: 'weekly' })).toMatch(/plan length/);
    expect(durationProblem({ durationUnit: 'custom', durationCount: 5 })).toMatch(/days, weeks or months/);
    expect(durationProblem({ durationUnit: 'custom', durationCount: 5, durationPeriod: 'years' })).toMatch(/days, weeks or months/);
    for (const bad of [0, -3, 1.5, 'abc', null, undefined]) {
      expect(durationProblem({ durationUnit: 'custom', durationCount: bad, durationPeriod: 'days' })).toMatch(/whole number/);
    }
    expect(durationProblem({ durationUnit: 'custom', durationCount: 3651, durationPeriod: 'days' })).toMatch(/at most 3650 days/);
    expect(durationProblem({ durationUnit: 'custom', durationCount: 521, durationPeriod: 'weeks' })).toMatch(/at most 520 weeks/);
    expect(durationProblem({ durationUnit: 'custom', durationCount: 121, durationPeriod: 'months' })).toMatch(/at most 120 months/);
  });
});
