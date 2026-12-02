import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowUpRight, ChevronLeft, ChevronRight, TrendingUp } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { dashboardAPI } from '../services/api';
import { useChartColors } from '../utils/chartColors';
import { dayText, periodText, shiftDate } from '../utils/revenuePeriod';
import Widget from './Widget';

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const compact = (n) => new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const METHOD = { cash: 'Cash', card: 'Card', upi: 'UPI', netbanking: 'Net banking', other: 'Other' };
const VIEWS = [['day', 'Day'], ['week', 'Week'], ['month', 'Month']];
const COMPARED = { day: 'vs the day before', week: 'vs the week before', month: 'vs the month before' };
const INK = {
  light: { muted: '#7A8499', grid: '#E3E6EC', tooltip: '#FFFFFF', border: '#DDE1E8', cursor: '#F2F4F7' },
  dark: { muted: '#A3ABBC', grid: '#242935', tooltip: '#1A1E26', border: '#2C3340', cursor: '#222733' },
};
const control = 'rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 dark:border-white/10 dark:bg-transparent dark:text-gray-200 dark:[color-scheme:dark]';

// Money collected, day by day: a month (shown first), a week or a single day, for any date.
export default function RevenueOverview({ branchId = '', refreshKey = 0, className = '' }) {
  const { theme } = useTheme();
  const chart = useChartColors();
  const ink = INK[theme];
  const [view, setView] = useState('month');
  const [date, setDate] = useState(''); // '' = today, as the branch sees it
  const [asList, setAsList] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    setError('');
    dashboardAPI.revenue({ view, ...(date ? { date } : {}), ...(branchId ? { branchId } : {}) })
      .then((r) => current && setData(r.data))
      .catch((e) => current && setError(e.response?.data?.message || 'Could not load the revenue.'));
    return () => { current = false; };
  }, [view, date, branchId, refreshKey]);

  // The reply for a view just left must not be drawn as the new one.
  const shown = data && data.view === view ? data : null;
  const anchor = date || shown?.today || data?.today || '';
  const atLatest = !!shown && shown.to >= shown.today;
  const rows = shown?.days.map((d) => ({ ...d, label: view === 'week' ? dayText(d.date, { weekday: 'short', day: 'numeric' }) : String(Number(d.date.slice(8))) })) || [];

  const toggle = (
    <div role="group" aria-label="Revenue period" className="flex rounded-full border border-gray-200 p-0.5 dark:border-white/10">
      {VIEWS.map(([key, label]) => (
        <button key={key} type="button" aria-pressed={view === key} onClick={() => { setView(key); setAsList(false); }}
          className={`rounded-full px-3 py-1 text-xs font-medium ${view === key ? 'bg-accent-strong text-white dark:bg-accent dark:text-accent-ink' : 'text-gray-600 dark:text-gray-300'}`}>
          {label}
        </button>
      ))}
    </div>
  );

  return (
    <Widget title="Revenue overview" icon={TrendingUp} action={toggle} className={className} bodyClassName="flex min-h-0 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 px-4">
        <button type="button" aria-label={`Previous ${view}`} className={control} disabled={!anchor} onClick={() => setDate(shiftDate(view, anchor, -1))}><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
        {view === 'month'
          ? <input type="month" aria-label="Month" className={control} value={anchor.slice(0, 7)} max={shown?.today.slice(0, 7)} onChange={(e) => setDate(e.target.value ? `${e.target.value}-01` : '')} />
          : <input type="date" aria-label={view === 'week' ? 'Any day of the week' : 'Day'} className={control} value={anchor} max={shown?.today} onChange={(e) => setDate(e.target.value)} />}
        <button type="button" aria-label={`Next ${view}`} className={`${control} disabled:opacity-40`} disabled={!anchor || atLatest} onClick={() => setDate(shiftDate(view, anchor, 1))}><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
        {date && <button type="button" className="text-xs font-medium text-accent-strong dark:text-accent" onClick={() => setDate('')}>Today</button>}
        {view !== 'day' && <button type="button" aria-pressed={asList} className={`${control} ml-auto`} onClick={() => setAsList((v) => !v)}>{asList ? 'Show chart' : 'Show list'}</button>}
      </div>

      {error && <p role="alert" className="px-4 pt-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!shown ? <p className="px-4 py-4 text-sm text-gray-500 dark:text-gray-400">{error ? '' : 'Loading...'}</p> : (
        <>
          <div className="px-4 pt-2">
            <p className="text-3xl font-extrabold tracking-tight text-gray-900 dark:text-white">{inr(shown.total)}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400">{periodText(shown)} · {shown.count} payment{shown.count === 1 ? '' : 's'}</p>
            {shown.changePct !== null && (
              <p className={`mt-0.5 flex items-center gap-1 text-sm ${shown.changePct >= 0 ? 'text-accent-strong dark:text-accent' : 'text-red-500 dark:text-red-400'}`}>
                <ArrowUpRight className={`h-4 w-4 ${shown.changePct < 0 ? 'rotate-90' : ''}`} aria-hidden="true" />
                {Math.abs(shown.changePct)}% {shown.changePct >= 0 ? 'more' : 'less'} <span className="text-gray-500 dark:text-gray-400">{COMPARED[view]}{shown.to >= shown.today ? ' so far' : ''}</span>
              </p>
            )}
          </div>

          {view === 'day' ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2" style={{ minHeight: 180 }}>
              {shown.byMethod.length > 0 && <p className="mb-2 text-xs text-gray-500 dark:text-gray-400">{shown.byMethod.map((m) => `${METHOD[m.method] || m.method} ${inr(m.amount)}`).join('  ·  ')}</p>}
              {shown.payments?.length ? (
                <ul className="divide-y divide-gray-100 dark:divide-white/5">
                  {shown.payments.map((p) => (
                    <li key={p._id} className="flex items-center gap-3 py-2 text-sm">
                      <span className="w-16 shrink-0 text-xs text-gray-500 dark:text-gray-400">{new Date(p.paidAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: shown.timezone })}</span>
                      <span className="min-w-0 flex-1 truncate text-gray-900 dark:text-gray-100">{p.member?.name || 'Member'}</span>
                      <span className="text-xs text-gray-500 dark:text-gray-400">{METHOD[p.method] || p.method}</span>
                      <span className="font-semibold text-gray-900 dark:text-gray-100">{inr(p.amount)}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="py-6 text-center text-sm text-gray-500 dark:text-gray-400">Nothing collected on this day.</p>}
              {shown.count > (shown.payments?.length || 0) && <p className="pt-2 text-xs text-gray-500">Showing the latest {shown.payments.length}. The Payments page has them all.</p>}
            </div>
          ) : asList ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2" style={{ minHeight: 180 }}>
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-gray-500 dark:text-gray-400"><th className="py-1 font-medium">Day</th><th className="py-1 text-right font-medium">Payments</th><th className="py-1 text-right font-medium">Collected</th></tr></thead>
                <tbody>
                  {shown.days.filter((d) => !d.future).reverse().map((d) => (
                    <tr key={d.date} className="border-t border-gray-100 dark:border-white/5">
                      <td className="py-1.5"><button type="button" className="text-gray-900 hover:underline dark:text-gray-100" onClick={() => { setView('day'); setDate(d.date); setAsList(false); }}>{dayText(d.date, { weekday: 'short', day: 'numeric', month: 'short' })}</button></td>
                      <td className="py-1.5 text-right tabular-nums text-gray-500 dark:text-gray-400">{d.count}</td>
                      <td className="py-1.5 text-right tabular-nums font-medium text-gray-900 dark:text-gray-100">{inr(d.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="relative min-h-0 flex-1" style={{ minHeight: 180 }}>
              <div className="absolute inset-0 px-1 pb-2 pt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={rows} margin={{ top: 8, right: 14, left: 0, bottom: 0 }} barCategoryGap={2}>
                    <CartesianGrid vertical={false} stroke={ink.grid} />
                    <XAxis dataKey="label" tick={{ fill: ink.muted, fontSize: 12 }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={6} />
                    <YAxis tick={{ fill: ink.muted, fontSize: 12 }} axisLine={false} tickLine={false} tickFormatter={compact} width={44} allowDecimals={false} />
                    <Tooltip cursor={{ fill: ink.cursor }} contentStyle={{ background: ink.tooltip, border: `1px solid ${ink.border}`, borderRadius: 12, fontSize: 12 }} labelStyle={{ color: ink.muted }}
                      labelFormatter={(_, items) => (items?.[0] ? dayText(items[0].payload.date, { weekday: 'long', day: 'numeric', month: 'short' }) : '')}
                      formatter={(v, _, item) => [`${inr(v)} from ${item.payload.count} payment${item.payload.count === 1 ? '' : 's'}`, 'Collected']} />
                    <Bar dataKey="amount" fill={chart.accent} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} cursor="pointer"
                      onClick={(bar) => { const d = bar?.payload || bar; if (d?.date && !d.future) { setView('day'); setDate(d.date); } }} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </>
      )}
    </Widget>
  );
}
