// The reminder a member sees on their home screen when their plan is about to end or has ended. Worked out from the member's own
// dates in the app (no server setting, no network), so it shows offline and for every gym. Same rules as the web member app.

export const NUDGE_DAYS = 7;
const DAY = 86_400_000;

const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const dateLabel = (d: string | Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** The text to show, or null when there is nothing to remind about. */
export function renewalNudge({ end, status }: { end?: string | Date | null; status?: string }, now = Date.now(), { inApp = false } = {}): { text: string } | null {
  if (!end) return null; // no plan: the home screen already says so
  if (status === 'frozen' || status === 'cancelled') return null;
  const at = new Date(end).getTime();
  if (!Number.isFinite(at)) return null;
  if (status === 'expired' || at < now) return { text: `Your membership ended on ${dateLabel(end)}. ${inApp ? 'Tap to renew' : 'Renew at the front desk'} to keep training.` };
  const left = Math.round((startOfDay(at) - startOfDay(now)) / DAY); // whole calendar days: ending later today is "today"
  if (left > NUDGE_DAYS) return null;
  const when = left <= 0 ? 'today' : left === 1 ? 'tomorrow' : `in ${left} days`;
  return { text: `Your membership ends ${when} (${dateLabel(end)}). ${inApp ? 'Tap to renew' : 'Renew at the front desk'} to keep training without a break.` };
}
