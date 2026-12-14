export const DURATION_MONTHS = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12 };

// The ready-made lengths, and the units a gym can build its own length from (mirrors backend/utils/planDuration.js).
export const STANDARD_DURATIONS = [['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['half_yearly', 'Half-yearly'], ['yearly', 'Yearly']];
export const CUSTOM_PERIODS = [['days', 'Days'], ['weeks', 'Weeks'], ['months', 'Months']];
export const MAX_CUSTOM = { days: 3650, weeks: 520, months: 120 };
const STANDARD_LABEL = Object.fromEntries(STANDARD_DURATIONS);
const SINGULAR = { days: 'day', weeks: 'week', months: 'month' };

const unitOf = (plan) => (typeof plan === 'string' ? plan : plan?.durationUnit);

/** "7 days", "1 month", "18 months" for a custom length; null for a ready-made one. */
export const customLengthText = (plan) => {
  if (unitOf(plan) !== 'custom') return null;
  const n = Number(plan.durationCount);
  return `${n} ${n === 1 ? SINGULAR[plan.durationPeriod] : plan.durationPeriod}`;
};

/** What to show for a plan's length: "Monthly", "Half-yearly", "7 days". Takes a plan (or just a unit name). */
export const planLengthLabel = (plan) => customLengthText(plan) || STANDARD_LABEL[unitOf(plan)] || String(unitOf(plan) || '').replace(/_/g, ' ');

/** "for one monthly term" / "for 7 days": the length in a sentence. */
export const planTermPhrase = (plan) => customLengthText(plan) ? `for ${customLengthText(plan)}` : `for one ${String(unitOf(plan) || '').replace(/_/g, ' ')} term`;

const addMonthsUtc = (y, m, d, months) => {
  const target = m - 1 + months;
  const lastDay = new Date(Date.UTC(y, target + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, target, Math.min(d, lastDay)));
};

// Mirrors backend/utils/planDuration.js so the end date previewed in the form is the one
// the server will store: the same day next month, clamped to the last day when that
// month is shorter (31 Oct + 1 month = 30 Nov, not 1 Dec); a custom number of days or weeks is plain calendar days.
// Works on a 'YYYY-MM-DD' string in UTC so the browser's timezone cannot shift the day. `plan` is a plan or a unit name.
export const addPlanMonths = (isoDate, plan) => {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  let end;
  if (unitOf(plan) === 'custom') {
    const count = Number(plan.durationCount);
    if (plan.durationPeriod === 'months') end = addMonthsUtc(y, m, d, count);
    else end = new Date(Date.UTC(y, m - 1, d + count * (plan.durationPeriod === 'weeks' ? 7 : 1)));
  } else {
    end = addMonthsUtc(y, m, d, DURATION_MONTHS[unitOf(plan)]);
  }
  return end.toISOString().slice(0, 10);
};
