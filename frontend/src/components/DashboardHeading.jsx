import { Clock } from 'lucide-react';
import { muted, surface } from './ui';

export const todayText = () => new Date().toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

// The title row at the top of every dashboard: what this screen is, and on the right today's date (or whatever the screen puts there).
export default function DashboardHeading({ title, subtitle, children }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="font-headline text-[28px] font-bold leading-[34px] tracking-tight text-gray-900 dark:text-gray-100">{title}</h1>
        {subtitle && <p className={`${muted} mt-1 text-sm`}>{subtitle}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {children || (
          <span className={`${surface} inline-flex items-center gap-1.5 !rounded-lg px-3 py-1.5 text-xs font-medium tabular-nums text-gray-900 dark:text-gray-100`}>
            <Clock className="h-4 w-4 text-gray-500 dark:text-gray-300" aria-hidden="true" />{todayText()}
          </span>
        )}
      </div>
    </div>
  );
}
