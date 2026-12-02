// Moving between periods and naming them. Dates are plain "2026-11-29" text, worked on in UTC so no time zone can move them.
export type RevenueView = 'day' | 'week' | 'month';
const parse = (key: string) => new Date(`${key}T00:00:00Z`);
const key = (d: Date) => d.toISOString().slice(0, 10);

/** The same view one period earlier (step -1) or later (step 1). A month step lands on its first day, so 31 January + 1 is February. */
export const shiftDate = (view: RevenueView, date: string, step: number) => {
  const d = parse(date);
  if (view === 'month') return key(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + step, 1)));
  d.setUTCDate(d.getUTCDate() + step * (view === 'week' ? 7 : 1));
  return key(d);
};

export const dayText = (date: string, options: Intl.DateTimeFormatOptions) => parse(date).toLocaleDateString('en-IN', { ...options, timeZone: 'UTC' });

export const periodText = ({ view, from, to }: { view: RevenueView; from: string; to: string }) => {
  if (view === 'month') return dayText(from, { month: 'long', year: 'numeric' });
  if (view === 'week') return `${dayText(from, { day: 'numeric', month: 'short' })} to ${dayText(to, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  return dayText(from, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
};
