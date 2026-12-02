import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  AlertTriangle, ArrowRight, BarChart3, Bell, CalendarCheck, Clock, CreditCard, Dumbbell, Megaphone, MessageCircle, QrCode, RefreshCw, UserPlus, Users, Wrench, IndianRupee } from 'lucide-react';
import { dashboardAPI } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useFeature } from '../../hooks/useFeature';
import { useTheme } from '../../context/ThemeContext';
import { useChartColors } from '../../utils/chartColors';
import StatCard from '../../components/StatCard';
import MemberPhoto from '../../components/MemberPhoto';

// The branch dashboard: a greeting, five key numbers, how busy the gym is, today's classes, who just came in, what needs attention,
// shortcuts, how each branch is doing, and which trainers are free. Every number comes from one call (GET /api/dashboard/overview);
// how each is worked out is written beside that endpoint (backend/controllers/dashboardOverviewController.js).

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const clock = (d) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const card = 'rounded-3xl border border-gray-100 bg-white p-4 shadow-[0_8px_28px_-14px_rgba(30,41,59,0.16)] dark:border-white/5 dark:bg-gray-800/80 sm:p-5';
const title = 'flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-gray-100';
const link = 'inline-flex items-center gap-1 text-sm font-medium text-accent-strong hover:underline dark:text-accent';
const muted = 'text-xs text-gray-500 dark:text-gray-400';

const INK = {
  light: { muted: '#7A8499', grid: '#E3E6EC', tooltip: '#FFFFFF', border: '#DDE1E8' },
  dark: { muted: '#A3ABBC', grid: '#242935', tooltip: '#1A1E26', border: '#2C3340' },
};

const hourLabel = (h) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;
const dayLabel = (iso, long) => { const d = new Date(`${iso}T12:00:00`); return long ? d.toLocaleDateString([], { weekday: 'short', day: 'numeric' }) : String(d.getDate()); };

// ---------- cards ----------

function Pill({ tone = 'gray', children }) {
  const tones = {
    green: 'bg-[#E3F9ED] text-accent-strong dark:bg-accent/15 dark:text-accent',
    amber: 'bg-[#FDEFCB] text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
    red: 'bg-[#FFEFED] text-red-600 dark:bg-red-400/15 dark:text-red-300',
    indigo: 'bg-[#EAE2FE] text-violet-700 dark:bg-[#A596FF]/15 dark:text-[#C9BFFF]',
    gray: 'bg-gray-100 text-gray-600 dark:bg-white/10 dark:text-gray-300',
  };
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${tones[tone]}`}>{children}</span>;
}

function AttendanceTrend({ data }) {
  const [range, setRange] = useState('today');
  const { theme } = useTheme();
  const ink = INK[theme];
  const chart = useChartColors();
  const points = useMemo(() => {
    if (range === 'today') {
      const used = data.today.map((h) => h.count);
      const first = Math.max(0, used.findIndex((n) => n > 0) - 1);
      const last = Math.min(23, used.length - 1 - [...used].reverse().findIndex((n) => n > 0) + 1);
      const from = used.some((n) => n > 0) ? Math.min(first, 5) : 5; // always show from the morning, earlier only if someone came earlier
      const to = used.some((n) => n > 0) ? Math.max(last, 21) : 21;
      return data.today.filter((h) => h.hour >= from && h.hour <= to).map((h) => ({ label: hourLabel(h.hour), count: h.count }));
    }
    const rows = range === 'week' ? data.week : data.month;
    return rows.map((d) => ({ label: dayLabel(d.date, range === 'week'), count: d.count }));
  }, [data, range]);
  const total = points.reduce((n, p) => n + p.count, 0);
  const peak = points.reduce((b, p) => (p.count > b.count ? p : b), { count: 0 });
  return (
    <section className={`${card} flex flex-col`} aria-label="Attendance trend">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={title}><BarChart3 className="h-5 w-5 text-accent-strong dark:text-accent" aria-hidden="true" />Attendance trend</h3>
        <div role="group" aria-label="Range" className="inline-flex rounded-full bg-gray-100 p-1 dark:bg-white/10">
          {[['today', 'Today'], ['week', 'Week'], ['month', 'Month']].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={range === k} onClick={() => setRange(k)} className={`rounded-full px-3.5 py-1 text-sm font-medium transition ${range === k ? 'bg-accent-strong text-white shadow dark:bg-accent dark:text-accent-ink' : 'text-gray-600 dark:text-gray-300'}`}>{l}</button>
          ))}
        </div>
      </header>
      <p className={`${muted} mt-1`}>{total} check-in{total === 1 ? '' : 's'}{peak.count ? ` · busiest: ${peak.label} (${peak.count})` : ''}</p>
      <div className="mt-2 h-60 min-h-0">
        {total === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-gray-500 dark:text-gray-400">No check-ins {range === 'today' ? 'yet today' : 'in this period'}.</div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="att-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor={chart.accent} stopOpacity={chart.dark ? 0.35 : 0.22} />
                  <stop offset="1" stopColor={chart.accent} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke={ink.grid} />
              <XAxis dataKey="label" tick={{ fill: ink.muted, fontSize: 12 }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={18} />
              <YAxis tick={{ fill: ink.muted, fontSize: 12 }} axisLine={false} tickLine={false} allowDecimals={false} width={32} />
              <Tooltip contentStyle={{ background: ink.tooltip, border: `1px solid ${ink.border}`, borderRadius: 12, fontSize: 12 }} formatter={(v) => [`${v} check-in${v === 1 ? '' : 's'}`, '']} separator="" />
              <Area type="monotone" dataKey="count" stroke={chart.accent} strokeWidth={2.5} fill="url(#att-fill)" dot={{ r: 3, fill: chart.accent, stroke: chart.dotRing, strokeWidth: 1 }} activeDot={{ r: 5 }} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}

const CLASS_TONE = { 'in-progress': ['green', 'In progress'], upcoming: ['indigo', 'Upcoming'], completed: ['gray', 'Finished'], cancelled: ['red', 'Cancelled'] };

function ClassSchedule({ classes, enabled }) {
  return (
    <section className={`${card} flex flex-col`} aria-label="Today's class schedule">
      <header className="flex items-center justify-between gap-2">
        <h3 className={title}><CalendarCheck className="h-5 w-5 text-accent-strong dark:text-accent" aria-hidden="true" />Class schedule</h3>
      </header>
      <div className="mt-3 flex-1 space-y-3 overflow-y-auto" style={{ maxHeight: 320 }}>
        {!enabled ? <p className="py-6 text-center text-sm text-gray-500 dark:text-gray-400">Classes are switched off for your gym.</p>
          : classes.length === 0 ? <p className="py-6 text-center text-sm text-gray-500 dark:text-gray-400">No classes scheduled for this day.</p>
            : classes.map((c) => {
              const [tone, label] = CLASS_TONE[c.status] || CLASS_TONE.upcoming;
              const full = c.capacity ? c.booked >= c.capacity : false;
              return (
                <div key={c.id} className="flex items-center gap-3">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#EAE2FE] text-violet-600 dark:bg-[#A596FF]/15 dark:text-[#C9BFFF]"><Dumbbell className="h-5 w-5" aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <p className={muted}>{clock(c.startAt)} – {clock(c.endAt)}</p>
                    <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{c.name}</p>
                    <p className={`${muted} truncate`}>{[c.room, c.trainer].filter(Boolean).join(' · ') || ' '}{c.capacity ? ` · ${c.booked}/${c.capacity} booked${full ? ' (full)' : ''}` : ''}</p>
                  </div>
                  <Pill tone={tone}>{label}</Pill>
                </div>
              );
            })}
      </div>
    </section>
  );
}

const BADGE = { member: ['green', 'Member'], expiring: ['amber', 'Expiring'], expired: ['red', 'Expired'], frozen: ['gray', 'Frozen'] };

function LiveFeed({ feed, isToday, enabled }) {
  return (
    <section className={`${card} flex flex-col`} aria-label="Live attendance feed">
      <header className="flex items-center justify-between gap-2">
        <h3 className={title}><span className={`h-2.5 w-2.5 rounded-full ${isToday ? 'bg-green-500' : 'bg-gray-300'}`} aria-hidden="true" />{isToday ? 'Live attendance' : 'Attendance'}</h3>
        <Link to="/attendance" className={link}>View all <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
      </header>
      <ul className="mt-3 space-y-3">
        {!enabled ? <li className="py-4 text-center text-sm text-gray-500 dark:text-gray-400">Attendance is switched off for your gym.</li>
          : feed.length === 0 ? <li className="py-4 text-center text-sm text-gray-500 dark:text-gray-400">No check-ins {isToday ? 'yet today' : 'on this day'}.</li>
            : feed.map((f) => {
              const [tone, label] = BADGE[f.badge] || BADGE.member;
              return (
                <li key={f.id} className="flex items-center gap-3">
                  <MemberPhoto member={{ _id: f.memberId, name: f.name, photoUrl: f.hasPhoto ? 'yes' : '' }} size={40} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{f.name}</p>
                    <p className={muted}>{f.checkOutAt ? `Checked out · ${clock(f.checkOutAt)}` : `Checked in · ${clock(f.checkInAt)}`}</p>
                  </div>
                  <Pill tone={tone}>{label}</Pill>
                </li>
              );
            })}
      </ul>
    </section>
  );
}

function Alerts({ alerts, modules }) {
  const rows = [
    { n: alerts.renewalsToConfirm, tone: 'indigo', icon: IndianRupee, text: (n) => `${n} renewal payment${n === 1 ? '' : 's'} to confirm`, sub: 'Paid from the member app', to: '/renewals', action: 'Check' },
    { n: alerts.expiredThisMonth, tone: 'red', icon: AlertTriangle, text: (n) => `${n} membership${n === 1 ? '' : 's'} expired`, sub: 'This month', to: '/members?status=expired', action: 'Take action' },
    { n: alerts.renewalsDue, tone: 'amber', icon: Clock, text: (n) => `${n} renewal${n === 1 ? '' : 's'} due`, sub: 'Next 7 days', to: '/members?expiring=7', action: 'Review' },
    { n: alerts.pendingOverdue, tone: 'indigo', icon: CreditCard, text: (n) => `${n} pending payment${n === 1 ? '' : 's'} overdue`, sub: alerts.pendingOverdueAmount ? inr(alerts.pendingOverdueAmount) : 'Overdue', to: '/payments', action: 'Collect' },
    ...(modules.equipment ? [{ n: alerts.maintenanceDue, tone: 'gray', icon: Wrench, text: (n) => `${n} equipment service${n === 1 ? '' : 's'} due`, sub: 'Maintenance', to: '/equipment', action: 'View' }] : []),
  ].filter((r) => r.n > 0);
  const total = rows.reduce((n, r) => n + r.n, 0);
  const iconTone = { red: 'bg-[#FFEFED] text-red-500', amber: 'bg-[#FDEFCB] text-amber-600', indigo: 'bg-[#EAE2FE] text-violet-600', gray: 'bg-gray-100 text-gray-600' };
  return (
    <section className={`${card} flex flex-col`} aria-label="Membership alerts">
      <header className="flex items-center justify-between gap-2">
        <h3 className={title}><Bell className="h-5 w-5 text-red-500" aria-hidden="true" />Membership alerts{total > 0 && <span className="rounded-full bg-red-500 px-2 py-0.5 text-xs font-bold text-white">{rows.length}</span>}</h3>
        <Link to="/members" className={link}>View all <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
      </header>
      <ul className="mt-3 space-y-3">
        {rows.length === 0 ? <li className="py-4 text-center text-sm text-gray-500 dark:text-gray-400">All clear. Nothing needs attention.</li> : rows.map((r) => (
          <li key={r.to} className="flex items-center gap-3">
            <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${iconTone[r.tone]} dark:bg-white/10`}><r.icon className="h-5 w-5" aria-hidden="true" /></span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{r.text(r.n)}</p>
              <p className={muted}>{r.sub}</p>
            </div>
            <Link to={r.to} className="shrink-0 rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold text-accent-strong hover:bg-gray-200 dark:bg-white/10 dark:text-accent">{r.action} →</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function QuickActions({ qr, remind, announcements }) {
  const actions = [
    { label: 'Register Member', to: '/members?add=1', icon: UserPlus },
    { label: 'Collect Payment', to: '/payments', icon: CreditCard },
    { label: 'Check-in', to: qr ? '/scan' : '/attendance', icon: QrCode },
    { label: 'Renew Membership', to: '/members?expiring=30', icon: RefreshCw },
    remind ? { label: 'WhatsApp reminders', to: '/members?remind=1', icon: MessageCircle } : { label: 'Reports', to: '/reports', icon: BarChart3 },
    announcements ? { label: 'Announcement', to: '/announcements', icon: Megaphone } : { label: 'Members', to: '/members', icon: Users },
  ];
  return (
    <section className={card} aria-label="Quick actions">
      <h3 className={title}>⚡ Quick actions</h3>
      <div className="mt-3 grid grid-cols-3 gap-3">
        {actions.map((a) => (
          <Link key={a.label} to={a.to} className="flex flex-col items-center gap-2 rounded-2xl border border-gray-200 bg-gray-50 px-1.5 py-4 text-center text-xs font-medium text-gray-800 transition hover:border-accent-strong/50 hover:bg-accent-strong/5 dark:border-white/5 dark:bg-white/5 dark:text-gray-100">
            <a.icon className="h-6 w-6 text-accent-strong dark:text-accent" aria-hidden="true" />
            {a.label}
          </Link>
        ))}
      </div>
    </section>
  );
}

function BranchPerformance({ rows, selected }) {
  return (
    <section className={card} aria-label="Branch performance">
      <header className="flex items-center justify-between gap-2">
        <h3 className={title}><BarChart3 className="h-5 w-5 text-accent-strong dark:text-accent" aria-hidden="true" />Branch performance</h3>
        <Link to="/reports" className={link}>View report <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
      </header>
      <p className={`${muted} mt-1`}>Share of active members who came in the last 30 days.</p>
      <ul className="mt-3 space-y-4">
        {rows.length === 0 ? <li className="py-4 text-center text-sm text-gray-500 dark:text-gray-400">No branches yet.</li> : rows.map((b) => (
          <li key={b.branchId}>
            <div className="flex items-baseline justify-between gap-2">
              <span className={`truncate text-sm font-semibold ${selected === b.branchId ? 'text-accent-strong dark:text-accent' : 'text-gray-900 dark:text-gray-100'}`}>{b.name}</span>
              <span className="text-sm font-bold text-gray-900 dark:text-white">{b.engagementPct}%
                {b.deltaPct !== 0 && <span className={`ml-1 text-xs font-semibold ${b.deltaPct > 0 ? 'text-accent-strong dark:text-accent' : 'text-red-500'}`}>{b.deltaPct > 0 ? '↑' : '↓'} {Math.abs(b.deltaPct)}%</span>}
              </span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-white/10" role="progressbar" aria-valuenow={b.engagementPct} aria-valuemin={0} aria-valuemax={100} aria-label={`${b.name} engagement`}>
              <div className="h-full rounded-full bg-accent-strong dark:bg-accent" style={{ width: `${Math.max(2, b.engagementPct)}%` }} />
            </div>
            <p className={`${muted} mt-1`}>{b.activeMembers} active member{b.activeMembers === 1 ? '' : 's'}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Trainers({ trainers, isToday }) {
  return (
    <section className={card} aria-label="Trainer availability">
      <header className="flex items-center justify-between gap-2">
        <h3 className={title}><Users className="h-5 w-5 text-accent-strong dark:text-accent" aria-hidden="true" />Trainer availability</h3>
        <Link to="/trainers" className={link}>View all <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
      </header>
      <ul className="mt-3 space-y-3">
        {trainers.length === 0 ? <li className="py-4 text-center text-sm text-gray-500 dark:text-gray-400">No trainers yet.</li> : trainers.slice(0, 6).map((t) => (
          <li key={t.id} className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#EAE2FE] text-sm font-bold text-violet-700 dark:bg-[#A596FF]/15 dark:text-[#C9BFFF]">{t.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{t.name}</p>
              <p className={`${muted} truncate`}>{t.status === 'in-session' && t.busyUntil ? `Busy until ${clock(t.busyUntil)}` : t.nextAt ? `Next at ${clock(t.nextAt)}` : t.specialization || 'Trainer'}</p>
            </div>
            {isToday ? <Pill tone={t.status === 'in-session' ? 'amber' : 'green'}>{t.status === 'in-session' ? 'In session' : 'Available'}</Pill> : <Pill>{t.sessionsToday} session{t.sessionsToday === 1 ? '' : 's'}</Pill>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function InsightsBanner() {
  return (
    <section className="flex flex-col justify-between gap-4 rounded-3xl bg-gradient-to-br from-[#2B1F8F] via-[#4B3AC4] to-[#6C5CE7] p-5 text-white shadow-[0_8px_28px_-14px_rgba(75,58,196,0.6)]" aria-label="Insights">
      <div>
        <p className="text-lg font-extrabold leading-snug">Keep your members strong &amp; engaged</p>
        <p className="mt-1 text-sm text-white/80">See who is slipping away and who is thriving.</p>
      </div>
      <Link to="/reports" className="inline-flex w-fit items-center gap-1 rounded-full bg-white px-4 py-2 text-sm font-semibold text-[#3B2FB0]">View insights <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
    </section>
  );
}

// ---------- the screen ----------

export default function BranchOverview({ branches = [], showBranchPicker = false }) {
  const { user } = useAuth();
  const qr = useFeature('features:qrCheckIn');
  const remind = useFeature('features:whatsappReminders');
  const announcements = useFeature('features:announcements');
  const [date, setDate] = useState('');
  const [branchId, setBranchId] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => dashboardAPI.overview({ date: date || undefined, branchId: branchId || undefined })
    .then((r) => { setData(r.data); setError(''); })
    .catch((e) => setError(e?.response?.data?.message || 'Could not load the dashboard. Pull to retry.')), [date, branchId]);
  useEffect(() => { load(); }, [load]);
  // Today's numbers move: look again every minute while the tab is open and on screen.
  useEffect(() => {
    if (date) return undefined;
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000);
    return () => clearInterval(t);
  }, [date, load]);

  if (!data) return <div className="p-6 text-sm text-gray-500 dark:text-gray-400">{error || 'Loading...'}</div>;
  const k = data.kpis;
  const m = data.modules || {};
  const dayText = new Date(`${data.date}T12:00:00`).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const first = (user?.name || '').split(' ')[0];

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-gray-900 dark:text-white sm:text-3xl">{data.isToday ? `${greeting()}${first ? `, ${first}` : ''}!` : `Dashboard for ${dayText}`}</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">{data.isToday ? "Here's what's happening at your gym today." : `Showing ${dayText}. Numbers about "now" are not shown for another day.`}{data.branch ? ` · ${data.branch.name}` : ''}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {showBranchPicker && branches.length > 1 && (
            <select aria-label="Branch" value={branchId} onChange={(e) => setBranchId(e.target.value)} className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100">
              <option value="">All branches</option>
              {branches.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}
            </select>
          )}
          <label className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100">
            <span className="sr-only">Day</span>
            <input type="date" aria-label="Day" value={date || data.date} onChange={(e) => setDate(e.target.value === data.date && data.isToday ? '' : e.target.value)} className="border-0 bg-transparent p-0 text-sm focus:ring-0 dark:[color-scheme:dark]" />
          </label>
          {date && <button type="button" onClick={() => setDate('')} className="rounded-xl border border-gray-200 px-3 py-2 text-sm font-medium text-accent-strong dark:border-gray-700 dark:text-accent">Today</button>}
        </div>
      </header>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" aria-label="Key numbers">
        <Link to="/attendance" className="block"><StatCard icon={CalendarCheck} tone="violet" label={data.isToday ? "Today's check-ins" : 'Check-ins'} value={k.checkins.value.toLocaleString('en-IN')} trend={k.checkins.changePct} series={k.checkins.series.map((d) => d.count)} hint={k.checkins.changePct === null ? 'No data to compare' : data.isToday ? 'vs same time yesterday' : 'vs the day before'} /></Link>
        <Link to="/attendance" className="block"><StatCard icon={Users} tone="lime" label="Currently inside" value={k.inside.value === null ? '—' : k.inside.value} hint={k.inside.value === null ? 'Only for today' : '● Live'} /></Link>
        <Link to="/members" className="block"><StatCard icon={UserPlus} tone="blue" label="New registrations" value={k.newMembers.value} trend={k.newMembers.changePct} series={k.newMembers.series.map((d) => d.count)} hint="Last 7 days" /></Link>
        <Link to="/payments" className="block"><StatCard icon={CreditCard} tone="amber" label="Pending payments" value={inr(k.pendingPayments.amount)} hint={`${k.pendingPayments.count} due${k.pendingPayments.overdueCount ? ` · ${k.pendingPayments.overdueCount} overdue` : ''}`} /></Link>
        <Link to="/members?expiring=7" className="col-span-2 block md:col-span-1"><StatCard icon={RefreshCw} tone="violet" label="Expiring memberships" value={k.expiring.count} hint={`Next ${k.expiring.windowDays} days`} /></Link>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-8"><AttendanceTrend data={data.attendance} /></div>
        <div className="lg:col-span-4"><ClassSchedule classes={data.classes} enabled={m.classes !== false} /></div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-4"><LiveFeed feed={data.feed} isToday={data.isToday} enabled={m.attendance !== false} /></div>
        <div className="lg:col-span-4"><Alerts alerts={data.alerts} modules={m} /></div>
        <div className="lg:col-span-4"><QuickActions qr={qr} remind={remind} announcements={announcements} /></div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-5"><BranchPerformance rows={data.performance} selected={data.branch?.id} /></div>
        <div className="lg:col-span-4"><Trainers trainers={data.trainers} isToday={data.isToday} /></div>
        <div className="lg:col-span-3"><InsightsBanner /></div>
      </div>
    </div>
  );
}
