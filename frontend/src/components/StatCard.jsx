import Sparkline from './Sparkline';
import { useChartColors } from '../utils/chartColors';
import { muted, pill, surface } from './ui';

/** Percent change from the second-last to the last number of a series, or null when there is nothing to compare. */
export const trendOf = (series = []) => {
  const nums = series.filter((n) => Number.isFinite(n));
  if (nums.length < 2) return null;
  const [prev, last] = [nums[nums.length - 2], nums[nums.length - 1]];
  if (!prev) return last ? 100 : null;
  return Math.round(((last - prev) / prev) * 100);
};

// A key number: its name, a badge or the change since last period, the number, and a line of detail. `series` adds a small
// trend line beside the number.
export default function StatCard({ label, value, compact = false, badge = null, badgeTone = 'accent', trend, series, hint }) {
  const chart = useChartColors();
  const change = trend === undefined ? trendOf(series) : trend;
  const shownBadge = badge ?? (change === null || change === undefined ? null : `${change >= 0 ? '+' : '\u2212'}${Math.abs(change)}%`);
  return (
    <div className={`${surface} flex h-full flex-col justify-between gap-3 ${compact ? 'px-4 py-3' : 'p-5 sm:p-6'}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 text-sm font-semibold leading-tight text-gray-500 dark:text-gray-300">{label}</span>
        {shownBadge && <span className={`${pill(badge ? badgeTone : change >= 0 ? 'accent' : 'red')} shrink-0 whitespace-nowrap`}>{shownBadge}</span>}
      </div>
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className={`font-headline font-bold tabular-nums tracking-tight text-gray-900 dark:text-gray-100 ${compact ? 'text-2xl' : 'text-[28px] leading-[34px]'}`}>{value}</div>
          {hint && <div className={`${muted} break-words tabular-nums`}>{hint}</div>}
        </div>
        {series && series.length > 1 && <Sparkline data={series} color={chart.accent} className="h-10 w-20 shrink-0" />}
      </div>
    </div>
  );
}
