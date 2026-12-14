// The four ready-made lengths, plus 'custom': a length the gym chooses (a number of days, weeks or months, e.g. a 7-day pass or an 18-month plan).
const STANDARD_UNITS = ['monthly', 'quarterly', 'half_yearly', 'yearly'];
const DURATION_UNITS = [...STANDARD_UNITS, 'custom'];

const UNIT_MONTHS = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12 };

// What a custom length may be made of, and the longest allowed (ten years) so a typo cannot hand a member an endless membership.
const CUSTOM_PERIODS = ['days', 'weeks', 'months'];
const MAX_CUSTOM = { days: 3650, weeks: 520, months: 120 };

// What the apps show in their length pickers, so no screen keeps its own copy of the list.
const STANDARD_LABELS = { monthly: 'Monthly', quarterly: 'Quarterly', half_yearly: 'Half-yearly', yearly: 'Yearly' };
const durationOptions = () => ({
  standard: STANDARD_UNITS.map((value) => ({ value, label: STANDARD_LABELS[value], months: UNIT_MONTHS[value] })),
  customPeriods: CUSTOM_PERIODS.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1), max: MAX_CUSTOM[value] })),
});

/** Null when the length is fine, otherwise a sentence saying what is wrong. Takes { durationUnit, durationCount, durationPeriod }. */
const durationProblem = ({ durationUnit, durationCount, durationPeriod } = {}) => {
  if (!DURATION_UNITS.includes(durationUnit)) return 'Choose a plan length.';
  if (durationUnit !== 'custom') return null;
  if (!CUSTOM_PERIODS.includes(durationPeriod)) return 'Choose whether the plan length is in days, weeks or months.';
  const n = Number(durationCount);
  if (!Number.isInteger(n) || n < 1) return 'The plan length must be a whole number, 1 or more.';
  if (n > MAX_CUSTOM[durationPeriod]) return `A plan can be at most ${MAX_CUSTOM[durationPeriod]} ${durationPeriod} long.`;
  return null;
};

// Calendar-month addition (not a fixed day count), so a monthly plan started on the
// 15th always ends on the 15th of the following month, regardless of month length.
//
// When the target month is shorter than the start day (31 Oct + 1 month, 29-31 Jan + 1
// month, 29 Feb + 1 year) the end is clamped to that month's last day. Plain
// setMonth() would overflow instead: "31 Nov" becomes 1 Dec, handing the member an
// extra month, and a 31 Jan monthly plan would end in March.
const addMonthsClamped = (date, months) => {
  const out = new Date(date);
  const day = out.getDate();
  out.setDate(1); // park on a day every month has, so setMonth cannot overflow
  out.setMonth(out.getMonth() + months);
  const lastDay = new Date(out.getFullYear(), out.getMonth() + 1, 0).getDate();
  out.setDate(Math.min(day, lastDay));
  return out;
};

// `plan` is a plan (or anything with durationUnit, durationCount and durationPeriod). A bare unit name ('monthly') still works.
// Days and weeks are plain calendar days; months follow the calendar-month rule above.
const addPlanDuration = (startDate, plan) => {
  const unit = typeof plan === 'string' ? plan : plan?.durationUnit;
  if (unit !== 'custom') return addMonthsClamped(startDate, UNIT_MONTHS[unit]);
  const count = Number(plan.durationCount);
  if (plan.durationPeriod === 'months') return addMonthsClamped(startDate, count);
  const out = new Date(startDate);
  out.setDate(out.getDate() + count * (plan.durationPeriod === 'weeks' ? 7 : 1));
  return out;
};

module.exports = { DURATION_UNITS, STANDARD_UNITS, UNIT_MONTHS, CUSTOM_PERIODS, MAX_CUSTOM, durationProblem, durationOptions, addPlanDuration };
