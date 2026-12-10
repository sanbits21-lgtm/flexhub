import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  AlertTriangle, BarChart3, Building2, CalendarCheck, Clock, CreditCard, IndianRupee, Megaphone, MessageCircle, QrCode, RefreshCw, Search, UserPlus, Users, Wrench,
} from 'lucide-react';
import { dashboardAPI } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useBrand } from '../../context/BrandContext';
import { useFeature } from '../../hooks/useFeature';
import { useTheme } from '../../context/ThemeContext';
import { useChartColors } from '../../utils/chartColors';
import { chartInk } from '../../utils/chartInk';
import { renewalMessage } from '../../utils/renewalReminder';
import { whatsappLink } from '../../utils/welcomeCard';
import DashboardHeading, { todayText } from '../../components/DashboardHeading';
import MemberPhoto from '../../components/MemberPhoto';
import RenewMembershipModal from '../../components/RenewMembershipModal';
import PulseHero from '../../components/PulseHero';
import { button, card, heading, inner, muted, pill, primaryButton, surface, textLink } from '../../components/ui';

// The owner's and branch manager's dashboard: four key numbers, how the gym is performing, today's schedule, the latest money and
// visitors, how the branches compare and who needs chasing. The numbers come from one call (GET /api/dashboard/overview); how each is
// worked out is written beside that endpoint (backend/controllers/dashboardOverviewController.js). The revenue chart asks
// GET /api/dashboard/revenue, only when it is opened.

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const count = (n) => Number(n || 0).toLocaleString('en-IN');
const clock = (d) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const signed = (n) => `${n >= 0 ? '+' : '−'}${Math.abs(n)}%`;
const METHOD = { cash: 'Cash', card: 'Card', upi: 'UPI', netbanking: 'Net banking', other: 'Other' };
const DAY = 86400000;

const hourLabel = (h) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;
const dayLabel = (iso, long) => { const d = new Date(`${iso}T12:00:00`); return long ? d.toLocaleDateString([], { weekday: 'short', day: 'numeric' }) : String(d.getDate()); };

const Empty = ({ children }) => <p className={`${muted} py-6 text-center`}>{children}</p>;

function CardHeader({ title, subtitle, to, linkText, children }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <h2 className={heading}>{title}</h2>
        {subtitle && <p className={muted}>{subtitle}</p>}
      </div>
      {to && <Link to={to} className={textLink}>{linkText} →</Link>}
      {children}
    </header>
  );
}

// ---------- performance chart ----------

function Segmented({ label, options, value, onChange, solid = false }) {
  return (
    <div role="group" aria-label={label} className="inline-flex gap-1 rounded-lg border border-gray-200 bg-gray-100 p-1 dark:border-gray-600 dark:bg-gray-700/50">
      {options.map(([key, text]) => {
        const on = value === key;
        const active = solid ? 'bg-accent-strong text-white dark:bg-accent dark:text-accent-ink' : 'bg-white text-gray-900 shadow-sm dark:bg-gray-600 dark:text-gray-100';
        return <button key={key} type="button" aria-pressed={on} onClick={() => onChange(key)} className={`rounded-md px-3 py-1 text-xs font-medium ${on ? active : 'text-gray-500 dark:text-gray-300'}`}>{text}</button>;
      })}
    </div>
  );
}

function attendancePoints(data, range) {
  if (range !== 'today') return (range === 'week' ? data.week : data.month).map((d) => ({ label: dayLabel(d.date, range === 'week'), value: d.count }));
  const used = data.today.map((h) => h.count);
  const any = used.some((n) => n > 0);
  const first = used.findIndex((n) => n > 0);
  const last = used.length - 1 - [...used].reverse().findIndex((n) => n > 0);
  const from = any ? Math.min(Math.max(0, first - 1), 6) : 6; // from the morning, earlier only if someone came earlier
  const to = any ? Math.max(Math.min(23, last + 1), 21) : 21;
  return data.today.filter((h) => h.hour >= from && h.hour <= to).map((h) => ({ label: hourLabel(h.hour), value: h.count }));
}

function useRevenue(open, range, date, branchId, stamp) {
  const [state, setState] = useState({ data: null, error: '' });
  const view = range === 'today' ? 'day' : range;
  useEffect(() => {
    if (!open) return undefined;
    let current = true;
    dashboardAPI.revenue({ view, ...(date ? { date } : {}), ...(branchId ? { branchId } : {}) })
      .then((r) => current && setState({ data: r.data, error: '' }))
      .catch((e) => current && setState({ data: null, error: e.response?.data?.message || 'Could not load the revenue.' }));
    return () => { current = false; };
  }, [open, view, date, branchId, stamp]);
  // The answer for a range just left must not be drawn as the new one.
  return { data: state.data?.view === view ? state.data : null, error: state.error };
}

function Performance({ attendance, isToday, date, branchId, stamp }) {
  const [metric, setMetric] = useState('attendance');
  const [range, setRange] = useState('today');
  const { theme } = useTheme();
  const ink = chartInk(theme);
  const chart = useChartColors();
  const money = metric === 'revenue';
  const revenue = useRevenue(money, range, date, branchId, stamp);
  const visits = useMemo(() => attendancePoints(attendance, range), [attendance, range]);

  // A single day of money has no line to draw: it is shown by how it was paid.
  const byMethod = money && range === 'today';
  const points = !money ? visits
    : !revenue.data ? []
      : byMethod ? revenue.data.byMethod.map((m) => ({ label: METHOD[m.method] || m.method, value: m.amount }))
        : revenue.data.days.filter((d) => !d.future).map((d) => ({ label: dayLabel(d.date, range === 'week'), value: d.amount }));
  const empty = !points.some((p) => p.value > 0);

  let summary = '';
  if (!money) {
    const peak = visits.reduce((best, p) => (p.value > best.value ? p : best), { value: 0 });
    summary = peak.value ? `Peak: ${peak.value} check-in${peak.value === 1 ? '' : 's'} ${range === 'today' ? 'at' : 'on'} ${peak.label}` : 'No check-ins to show';
  } else if (revenue.data) {
    const change = revenue.data.changePct;
    summary = `${inr(revenue.data.total)} collected${change === null ? '' : ` (${signed(change)} vs the ${revenue.data.view} before)`}`;
  }

  const axis = { tick: { fill: ink.muted, fontSize: 11 }, axisLine: false, tickLine: false };
  const tooltip = <Tooltip cursor={{ fill: ink.cursor, stroke: ink.grid }} contentStyle={{ background: ink.tooltip, border: `1px solid ${ink.border}`, borderRadius: 8, fontSize: 12 }} formatter={(v) => [money ? inr(v) : `${v} check-in${v === 1 ? '' : 's'}`, '']} separator="" />;
  const yAxis = <YAxis {...axis} width={44} allowDecimals={false} tickFormatter={(v) => (money ? `₹${new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 }).format(v)}` : v)} />;

  return (
    <section className={`${card} flex h-full flex-col gap-4`} aria-label="Performance">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented label="Performance metric" solid options={[['attendance', 'Attendance'], ['revenue', 'Revenue']]} value={metric} onChange={setMetric} />
          <p className="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">{summary}</p>
        </div>
        <Segmented label="Range" options={[['today', isToday ? 'Today' : 'Day'], ['week', 'Week'], ['month', 'Month']]} value={range} onChange={setRange} />
      </header>
      <div className="min-h-[13rem] flex-1">
        {money && !revenue.data ? <Empty>{revenue.error || 'Loading...'}</Empty> : empty ? <Empty>{money ? 'Nothing collected in this period.' : `No check-ins ${range === 'today' && isToday ? 'yet today' : 'in this period'}.`}</Empty> : (
          <ResponsiveContainer width="100%" height="100%" minHeight={208}>
            {byMethod ? (
              <BarChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={ink.grid} strokeDasharray="3 3" />
                <XAxis dataKey="label" {...axis} />
                {yAxis}
                {tooltip}
                <Bar dataKey="value" fill={chart.accent} radius={[4, 4, 0, 0]} maxBarSize={56} isAnimationActive={false} />
              </BarChart>
            ) : (
              <AreaChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="perf-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor={chart.accent} stopOpacity={0.28} />
                    <stop offset="1" stopColor={chart.accent} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke={ink.grid} strokeDasharray="3 3" />
                <XAxis dataKey="label" {...axis} interval="preserveStartEnd" minTickGap={18} />
                {yAxis}
                {tooltip}
                <Area type="linear" dataKey="value" stroke={chart.accent} strokeWidth={2.5} fill="url(#perf-fill)" dot={false} activeDot={{ r: 5, fill: chart.accent, stroke: chart.dotRing, strokeWidth: 2 }} isAnimationActive={false} />
              </AreaChart>
            )}
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}

// ---------- the other cards ----------

const CLASS_TONE = { 'in-progress': ['accent', 'In progress'], upcoming: ['gray', 'Upcoming'], completed: ['gray', 'Finished'], cancelled: ['red', 'Cancelled'] };

function Schedule({ classes, enabled, isToday }) {
  return (
    <section className={`${card} flex h-full flex-col gap-4`} aria-label="Class schedule">
      <CardHeader title={isToday ? "Today's schedule" : 'Schedule'} />
      <div className="flex max-h-72 flex-col gap-2 overflow-y-auto">
        {!enabled ? <Empty>Classes are switched off for your gym.</Empty>
          : classes.length === 0 ? <Empty>No classes scheduled for this day.</Empty>
            : classes.map((c) => {
              const [tone, label] = CLASS_TONE[c.status] || CLASS_TONE.upcoming;
              return (
                <div key={c.id} className={`${inner} flex items-center justify-between gap-2 p-2.5`}>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{c.name}</p>
                    <p className={`${muted} truncate tabular-nums`}>{[clock(c.startAt), c.room, c.trainer, c.capacity ? `${c.booked}/${c.capacity}` : ''].filter(Boolean).join(' · ')}</p>
                  </div>
                  <span className={pill(tone)}>{label}</span>
                </div>
              );
            })}
      </div>
    </section>
  );
}

function Collections({ payments, showBranch }) {
  const cell = 'py-2.5 pr-3';
  return (
    <section className={`${card} flex h-full flex-col gap-4`} aria-label="Recent collections">
      <CardHeader title="Recent collections" subtitle={showBranch ? 'Latest paid invoices across your branches' : 'Latest paid invoices'}>
        <Link to="/payments" className={button}>Record payment</Link>
      </CardHeader>
      {payments.length === 0 ? <Empty>No payments yet.</Empty> : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-gray-200 text-xs text-gray-500 dark:border-gray-600 dark:text-gray-300">
                {['Invoice', 'Member', ...(showBranch ? ['Branch'] : []), 'Amount', 'Method'].map((h) => <th key={h} className={`py-2 pr-3 font-medium ${h === 'Branch' ? 'hidden sm:table-cell' : ''}`}>{h}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-600">
              {payments.map((p) => (
                <tr key={p.id}>
                  <td className={`${cell} whitespace-nowrap font-mono text-[11px] text-gray-500 dark:text-gray-300 sm:text-xs`}>{p.invoiceNumber}</td>
                  <td className={`${cell} font-medium text-gray-900 dark:text-gray-100`}>{p.member || '—'}</td>
                  {showBranch && <td className={`${cell} hidden text-gray-500 dark:text-gray-300 sm:table-cell`}>{p.branch || '—'}</td>}
                  <td className={`${cell} tabular-nums text-gray-900 dark:text-gray-100`}>{inr(p.amount)}</td>
                  <td className="py-2.5"><span className={pill('accent')}>{METHOD[p.method] || p.method}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const BADGE = { member: ['accent', 'Member'], expiring: ['amber', 'Expiring'], expired: ['red', 'Expired'], frozen: ['gray', 'Frozen'] };

function LiveFeed({ feed, isToday, enabled }) {
  return (
    <section className={`${card} flex h-full flex-col gap-4`} aria-label="Live attendance feed">
      <header className="flex items-center justify-between gap-2">
        <h2 className={`${heading} flex items-center gap-2`}><span className={`h-2 w-2 rounded-full ${isToday ? 'bg-green-600' : 'bg-gray-400'}`} aria-hidden="true" />{isToday ? 'Live attendance' : 'Attendance'}</h2>
        <Link to="/attendance" className={textLink}>View all →</Link>
      </header>
      <ul className="max-h-72 divide-y divide-gray-200 overflow-y-auto dark:divide-gray-600">
        {!enabled ? <li><Empty>Attendance is switched off for your gym.</Empty></li>
          : feed.length === 0 ? <li><Empty>No check-ins {isToday ? 'yet today' : 'on this day'}.</Empty></li>
            : feed.map((f) => {
              const [tone, label] = BADGE[f.badge] || BADGE.member;
              return (
                <li key={f.id} className="flex items-center gap-3 py-2">
                  <MemberPhoto member={{ _id: f.memberId, name: f.name, photoUrl: f.hasPhoto ? 'yes' : '' }} size={36} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{f.name}</p>
                    <p className={`${muted} tabular-nums`}>{f.checkOutAt ? `Checked out · ${clock(f.checkOutAt)}` : `Checked in · ${clock(f.checkInAt)}`}</p>
                  </div>
                  <span className={pill(tone)}>{label}</span>
                </li>
              );
            })}
      </ul>
    </section>
  );
}

function BranchPerformance({ rows, selected, canManage }) {
  return (
    <section className={`${card} flex h-full flex-col gap-4`} aria-label="Branch performance">
      <CardHeader title="Branch performance" subtitle="Active members who came in the last 30 days" to={canManage ? '/branches' : ''} linkText="Manage" />
      <ul className="flex flex-col gap-3">
        {rows.length === 0 ? <li><Empty>No branches yet.</Empty></li> : rows.map((b) => (
          <li key={b.branchId} className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className={`truncate text-[13px] ${selected === b.branchId ? 'font-semibold text-accent-strong dark:text-accent' : 'text-gray-900 dark:text-gray-100'}`}>{b.name} <span className="text-gray-500 dark:text-gray-300">({b.activeMembers} active)</span></span>
              <span className="shrink-0 text-xs font-medium tabular-nums text-accent-strong dark:text-accent">
                {b.engagementPct}%
                {b.deltaPct !== 0 && <span className={`ml-1 ${b.deltaPct > 0 ? '' : 'text-red-600 dark:text-red-400'}`}>{b.deltaPct > 0 ? '↑' : '↓'}{Math.abs(b.deltaPct)}</span>}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700" role="progressbar" aria-valuenow={b.engagementPct} aria-valuemin={0} aria-valuemax={100} aria-label={`${b.name} engagement`}>
              <div className="h-full rounded-full bg-accent-strong dark:bg-accent" style={{ width: `${Math.max(2, b.engagementPct)}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

const standing = (end) => {
  const left = new Date(end).getTime() - Date.now();
  if (left >= 0) return { ended: false, text: `${Math.max(1, Math.ceil(left / DAY))}d left` };
  const ago = Math.floor(-left / DAY);
  return { ended: true, text: ago ? `Expired ${ago}d` : 'Expired today' };
};

function NeedingAction({ rows, urgent, gym, canRemind, showBranch, onRenew }) {
  return (
    <section className={`${card} flex h-full flex-col gap-4`} aria-label="Memberships needing action">
      <CardHeader title="Memberships needing action" subtitle="Follow up directly so they do not drift away">
        <div className="flex items-center gap-3">
          {urgent > 0 && <span className={pill('red')}>{urgent} urgent</span>}
          <Link to="/members?expiring=7" className={textLink}>View all →</Link>
        </div>
      </CardHeader>
      {rows.length === 0 ? <Empty>All clear. No plans are ending or recently ended.</Empty> : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {rows.map((m) => {
            const s = standing(m.membershipEnd);
            const remind = !s.ended && canRemind && !m.whatsappOptOut ? whatsappLink(m.phone, renewalMessage({ name: m.name, gym, planName: m.planName, endsOn: m.membershipEnd })) : null;
            return (
              <li key={m._id} className={`${inner} flex min-w-0 flex-col gap-2 p-3`}>
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{m.name}</p>
                  <span className={pill(s.ended ? 'red' : 'accent')}>{s.text}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate font-mono text-xs tabular-nums text-gray-500 dark:text-gray-300">{[m.phone, showBranch ? m.branch : ''].filter(Boolean).join(' · ')}</p>
                  {remind
                    ? <a href={remind} target="_blank" rel="noreferrer" className={button} aria-label={`Remind ${m.name} on WhatsApp`}>Remind</a>
                    : <button type="button" onClick={() => onRenew(m)} className={s.ended ? primaryButton : button} aria-label={`Renew ${m.name}`}>Renew</button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Alerts({ alerts, modules }) {
  const rows = [
    { n: alerts.renewalsToConfirm, icon: IndianRupee, text: (n) => `${n} renewal payment${n === 1 ? '' : 's'} to confirm`, sub: 'Paid from the member app', to: '/renewals', action: 'Check' },
    { n: alerts.expiredThisMonth, icon: AlertTriangle, text: (n) => `${n} membership${n === 1 ? '' : 's'} expired`, sub: 'This month', to: '/members?status=expired', action: 'Take action' },
    { n: alerts.renewalsDue, icon: Clock, text: (n) => `${n} renewal${n === 1 ? '' : 's'} due`, sub: 'Next 7 days', to: '/members?expiring=7', action: 'Review' },
    { n: alerts.pendingOverdue, icon: CreditCard, text: (n) => `${n} pending payment${n === 1 ? '' : 's'} overdue`, sub: alerts.pendingOverdueAmount ? inr(alerts.pendingOverdueAmount) : 'Overdue', to: '/payments', action: 'Collect' },
    ...(modules.equipment ? [{ n: alerts.maintenanceDue, icon: Wrench, text: (n) => `${n} equipment service${n === 1 ? '' : 's'} due`, sub: 'Maintenance', to: '/equipment', action: 'View' }] : []),
  ].filter((r) => r.n > 0);
  return (
    <section className={`${card} flex h-full flex-col gap-4`} aria-label="Alerts">
      <CardHeader title="Alerts">{rows.length > 0 && <span className={pill('red')}>{rows.length}</span>}</CardHeader>
      <ul className="flex flex-col gap-2">
        {rows.length === 0 ? <li><Empty>All clear. Nothing needs attention.</Empty></li> : rows.map((r) => (
          <li key={r.to} className={`${inner} flex items-center gap-3 p-2.5`}>
            <r.icon className="h-5 w-5 shrink-0 text-accent-strong dark:text-accent" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{r.text(r.n)}</p>
              <p className={muted}>{r.sub}</p>
            </div>
            <Link to={r.to} className={button}>{r.action}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Trainers({ trainers, isToday }) {
  return (
    <section className={`${card} flex h-full flex-col gap-4`} aria-label="Trainer availability">
      <CardHeader title="Trainer availability" to="/trainers" linkText="View all" />
      <ul className="divide-y divide-gray-200 dark:divide-gray-600">
        {trainers.length === 0 ? <li><Empty>No trainers yet.</Empty></li> : trainers.slice(0, 5).map((t) => (
          <li key={t.id} className="flex items-center gap-3 py-2">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-semibold text-gray-700 dark:bg-gray-700 dark:text-gray-100">{t.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{t.name}</p>
              <p className={`${muted} truncate`}>{t.status === 'in-session' && t.busyUntil ? `Busy until ${clock(t.busyUntil)}` : t.nextAt ? `Next at ${clock(t.nextAt)}` : t.specialization || 'Trainer'}</p>
            </div>
            {isToday ? <span className={pill(t.status === 'in-session' ? 'gray' : 'accent')}>{t.status === 'in-session' ? 'In session' : 'Available'}</span> : <span className={pill('gray')}>{t.sessionsToday} session{t.sessionsToday === 1 ? '' : 's'}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function QuickActions({ qr, remind, announcements }) {
  const actions = [
    { label: 'Register member', to: '/members?add=1', icon: UserPlus },
    { label: 'Collect payment', to: '/payments', icon: CreditCard },
    { label: 'Check-in', to: qr ? '/scan' : '/attendance', icon: QrCode },
    { label: 'Renew membership', to: '/members?expiring=30', icon: RefreshCw },
    remind ? { label: 'WhatsApp reminders', to: '/members?remind=1', icon: MessageCircle } : { label: 'Attendance', to: '/attendance', icon: CalendarCheck },
    announcements ? { label: 'Announcement', to: '/announcements', icon: Megaphone } : { label: 'Members', to: '/members', icon: Users },
  ];
  return (
    <nav className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6" aria-label="Quick actions">
      {actions.map((a, i) => (
        <Link key={a.label} to={a.to} className={`flex min-h-[4.5rem] items-center gap-3 rounded-2xl border px-4 text-sm font-semibold transition ${i === 0 ? 'border-transparent bg-gray-900 text-white hover:opacity-90 dark:bg-accent dark:text-accent-ink' : 'border-gray-200 bg-white text-gray-900 hover:border-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:hover:border-accent'}`}>
          <a.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
          {a.label}
        </Link>
      ))}
    </nav>
  );
}

// The front desk's first move: type a name or number and land on that member.
function DeskSearch() {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const submit = (e) => {
    e.preventDefault();
    const q = query.trim();
    navigate(q ? `/members?search=${encodeURIComponent(q)}` : '/members');
  };
  return (
    <form onSubmit={submit} role="search" className="relative">
      <Search className="pointer-events-none absolute left-5 top-1/2 h-6 w-6 -translate-y-1/2 text-gray-500 dark:text-gray-300" aria-hidden="true" />
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Find a member" placeholder="Who just walked in? Name or phone" className="h-16 w-full !rounded-2xl border-2 border-gray-900 bg-white pl-14 pr-4 text-lg text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100" />
    </form>
  );
}

// ---------- the branch switcher, in the top bar on wide screens ----------

function BranchSwitcher({ branches, value, onChange }) {
  const [slot, setSlot] = useState(null);
  useEffect(() => { setSlot(document.getElementById('topbar-branch')); }, []);
  const picker = (
    <label className={`${surface} inline-flex items-center gap-2 !rounded-lg px-3 py-1.5 dark:!bg-gray-700/50`}>
      <Building2 className="h-4 w-4 shrink-0 text-accent-strong dark:text-accent" aria-hidden="true" />
      <select aria-label="Branch" value={value} onChange={(e) => onChange(e.target.value)} className="max-w-[12rem] border-0 bg-transparent p-0 text-sm font-semibold text-gray-900 !shadow-none focus:ring-0 dark:bg-gray-800 dark:text-gray-100">
        <option value="">All branches ({branches.length})</option>
        {branches.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}
      </select>
    </label>
  );
  if (!slot) return picker;
  return (
    <>
      {createPortal(picker, slot)}
      <span className="md:hidden">{picker}</span>
    </>
  );
}

// ---------- the screen ----------

export default function BranchOverview({ branches = [], showBranchPicker = false }) {
  const { user } = useAuth();
  const { brand } = useBrand();
  const qr = useFeature('features:qrCheckIn');
  const remind = useFeature('features:whatsappReminders');
  const announcements = useFeature('features:announcements');
  const [date, setDate] = useState('');
  const [branchId, setBranchId] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [renewing, setRenewing] = useState(null);
  const [renewals, setRenewals] = useState(0); // a renewal adds money: the revenue chart asks again

  const load = useCallback(() => dashboardAPI.overview({ date: date || undefined, branchId: branchId || undefined })
    .then((r) => { setData(r.data); setError(''); })
    .catch((e) => setError(e?.response?.data?.message || 'Could not load the dashboard. Reload to try again.')), [date, branchId]);
  useEffect(() => { load(); }, [load]);
  // Today's numbers move: look again every minute while the tab is open and on screen.
  useEffect(() => {
    if (date) return undefined;
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000);
    return () => clearInterval(t);
  }, [date, load]);

  if (!data) return <div className="p-6 text-sm text-gray-500 dark:text-gray-300">{error || 'Loading...'}</div>;
  const k = data.kpis;
  const m = data.modules || {};
  const dayText = new Date(`${data.date}T12:00:00`).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const owner = user?.role === 'tenant-admin';
  const multi = owner && !data.branch && branches.length > 1;
  const inactive = Math.max(0, k.totalMembers - k.activeMembers);
  const urgent = data.alerts.expiredThisMonth + k.expiring.count;
  const checkins = `${count(k.checkins.value)} check-in${k.checkins.value === 1 ? '' : 's'} ${data.isToday ? 'today' : 'that day'}${k.checkins.changePct === null ? '' : ` · ${signed(k.checkins.changePct)}`}`;
  const dues = k.pendingPayments.count ? `${inr(k.pendingPayments.amount)} dues pending (${k.pendingPayments.count})` : 'No dues pending';

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-4 p-4 md:gap-6 md:p-6">
      <DashboardHeading
        title={data.isToday ? 'Today' : dayText}
        subtitle={data.isToday ? `Live floor, collections, class schedule and renewals${data.branch ? ` · ${data.branch.name}` : owner ? ' across all branches' : ''}.` : `Showing ${dayText}. Numbers about "now" are not shown for another day.`}
      >
        {showBranchPicker && branches.length > 1 && <BranchSwitcher branches={branches} value={branchId} onChange={setBranchId} />}
        <label className={`${surface} inline-flex items-center gap-2 !rounded-lg px-3 py-1.5 text-xs font-medium text-gray-900 dark:text-gray-100`}>
          <Clock className="h-4 w-4 text-gray-500 dark:text-gray-300" aria-hidden="true" />
          <span className="hidden sm:inline">{date ? 'Day' : todayText().split(',')[0]}</span>
          <input type="date" aria-label="Day" value={date || data.date} onChange={(e) => setDate(e.target.value === data.date && data.isToday ? '' : e.target.value)} className="border-0 bg-transparent p-0 text-xs !shadow-none focus:ring-0 dark:[color-scheme:dark]" />
        </label>
        {date && <button type="button" onClick={() => setDate('')} className={button}>Today</button>}
      </DashboardHeading>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {!owner && <DeskSearch />}

      <PulseHero
        title={data.isToday && k.inside.value !== null ? `${count(k.inside.value)} training now` : `${count(k.checkins.value)} check-in${k.checkins.value === 1 ? '' : 's'}`}
        note={checkins}
        hours={data.attendance.today}
        now={data.isToday ? new Date().getHours() : null}
        stats={[
          { label: 'Collected', value: inr(k.revenue.month), hint: dues, to: '/payments' },
          { label: 'Active members', value: count(k.activeMembers), hint: `of ${count(k.totalMembers)} · ${count(inactive)} inactive`, to: '/members' },
          { label: 'New this week', value: count(k.newMembers.value), to: '/members' },
          { label: 'Renewals', value: count(urgent), hint: `${count(data.alerts.expiredThisMonth)} expired · ${count(k.expiring.count)} due in ${k.expiring.windowDays}d`, to: '/members?expiring=7' },
        ]}
      />

      <QuickActions qr={qr} remind={remind} announcements={announcements} />

      <section className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-8"><NeedingAction rows={data.renewals} urgent={urgent} gym={brand?.name} canRemind={remind} showBranch={multi} onRenew={setRenewing} /></div>
        <div className="min-w-0 xl:col-span-4"><Alerts alerts={data.alerts} modules={m} /></div>
      </section>

      <section className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-8"><Performance attendance={data.attendance} isToday={data.isToday} date={date} branchId={branchId} stamp={renewals} /></div>
        <div className="min-w-0 xl:col-span-4"><Schedule classes={data.classes} enabled={m.classes !== false} isToday={data.isToday} /></div>
      </section>

      <section className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-7"><Collections payments={data.recentPayments} showBranch={multi} /></div>
        <div className="min-w-0 xl:col-span-5"><LiveFeed feed={data.feed} isToday={data.isToday} enabled={m.attendance !== false} /></div>
      </section>

      <section className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
        <BranchPerformance rows={data.performance} selected={data.branch?.id} canManage={owner} />
        <Trainers trainers={data.trainers} isToday={data.isToday} />
      </section>

      <RenewMembershipModal open={!!renewing} member={renewing} onClose={() => setRenewing(null)} onRenewed={() => { setRenewing(null); setRenewals((n) => n + 1); load(); }} />
    </div>
  );
}
