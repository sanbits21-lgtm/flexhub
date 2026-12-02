import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { BarChart, Button, Card, ErrorText, HomeSkeleton, Initials, LoadError, Muted, Pill, Row, Screen, Section, colors } from '../components/ui';
import { Sparkline, TrendArea } from '../components/OverviewCharts';
import { api, type ManagerSummary, type Overview } from '../lib/api';
import { useAuth } from '../lib/auth';
import { BranchBar } from '../components/BranchBar';
import { RevenueOverview } from '../components/RevenueOverview';
import { useBranch } from '../lib/branch';
import { rupees } from '../lib/format';
import { useLoad } from '../lib/hooks';

// The manager's home: greeting, five key numbers, how busy the gym is, today's classes, who just came in, what needs attention,
// shortcuts, how each branch is doing and which trainers are free. Every number comes from one call (GET /dashboard/overview); how
// each is worked out is written beside that endpoint. The owner can also open the revenue and branch charts further down.

type Icon = ComponentProps<typeof Ionicons>['name'];
const DAY = 86_400_000;
const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const isoDay = (offset: number) => { const d = new Date(Date.now() + offset * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'a' : 'p'}`;
const dayName = (iso: string, long: boolean) => { const d = new Date(`${iso}T12:00:00`); return long ? d.toLocaleDateString([], { weekday: 'short' }) : String(d.getDate()); };

const CLASS_TONE = { 'in-progress': ['success', 'In progress'], upcoming: ['info', 'Upcoming'], completed: ['neutral', 'Finished'], cancelled: ['danger', 'Cancelled'] } as const;
const BADGE = { member: ['success', 'Member'], expiring: ['warn', 'Expiring'], expired: ['danger', 'Expired'], frozen: ['neutral', 'Frozen'] } as const;

function KpiCard({ icon, tint, label, value, hint, change, series, onPress }: { icon: Icon; tint: string; label: string; value: string; hint?: string; change?: number | null; series?: number[]; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}: ${value}`} style={({ pressed }) => ({ width: 168, backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 14, opacity: pressed ? 0.85 : 1 })}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: `${tint}26`, alignItems: 'center', justifyContent: 'center' }}><Ionicons name={icon} size={19} color={tint} /></View>
        {change !== null && change !== undefined && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
            <Ionicons name={change >= 0 ? 'arrow-up' : 'arrow-down'} size={12} color={change >= 0 ? colors.success : colors.danger} />
            <Text style={{ color: change >= 0 ? colors.success : colors.danger, fontSize: 12, fontWeight: '700' }}>{Math.abs(change)}%</Text>
          </View>
        )}
      </View>
      <Text style={{ color: colors.ink, fontSize: 26, fontWeight: '800', letterSpacing: -0.6, marginTop: 10 }}>{value}</Text>
      <Text style={{ color: colors.muted, fontSize: 13 }} numberOfLines={1}>{label}</Text>
      {hint ? <Text style={{ color: colors.faint, fontSize: 11, marginTop: 1 }} numberOfLines={1}>{hint}</Text> : null}
      {series && series.length > 1 ? <View style={{ marginTop: 6 }}><Sparkline data={series} color={tint} width={140} height={30} /></View> : null}
    </Pressable>
  );
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <View style={{ flexDirection: 'row', backgroundColor: colors.surface2, borderRadius: 999, padding: 3 }} accessibilityRole="tablist">
      {options.map((o) => (
        <Pressable key={o.value} onPress={() => onChange(o.value)} accessibilityRole="tab" accessibilityState={{ selected: value === o.value }} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: value === o.value ? colors.accent : 'transparent' }}>
          <Text style={{ color: value === o.value ? colors.accentInk : colors.muted, fontSize: 13, fontWeight: '700' }}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function Empty({ text }: { text: string }) { return <Text style={{ color: colors.muted, fontSize: 14, textAlign: 'center', paddingVertical: 14 }}>{text}</Text>; }

export default function ManagerHome() {
  const { name, role, can } = useAuth();
  const { scoped, branchId, branchName, setBranchId } = useBranch();
  const [offset, setOffset] = useState(0);
  const [range, setRange] = useState<'today' | 'week' | 'month'>('today');
  const date = offset === 0 ? '' : isoDay(offset);

  const { data: o, error, loading, reload } = useLoad(() => api.get<Overview>(scoped(`/dashboard/overview${date ? `?date=${date}` : ''}`)), [branchId, date]);
  // The owner's analytics need the whole summary, which is far heavier than the rest of this screen: fetched only when asked for.
  const [analytics, setAnalytics] = useState(false);
  const { data: s, error: summaryError, reload: reloadSummary } = useLoad(() => (role === 'tenant-admin' && analytics ? api.get<ManagerSummary>(scoped('/dashboard/summary')) : Promise.resolve(null)), [branchId, role, analytics]);

  // Today's numbers move: look again every minute while this screen is open.
  useEffect(() => {
    if (offset !== 0) return undefined;
    const t = setInterval(() => { void reload(); }, 60_000);
    return () => clearInterval(t);
  }, [offset, reload]);

  const trend = useMemo(() => {
    if (!o) return [];
    if (range === 'today') {
      const used = o.attendance.today;
      const any = used.some((h) => h.count > 0);
      const first = any ? Math.min(5, Math.max(0, used.findIndex((h) => h.count > 0) - 1)) : 5;
      const last = any ? Math.max(21, 23 - [...used].reverse().findIndex((h) => h.count > 0)) : 21;
      return used.filter((h) => h.hour >= first && h.hour <= last).map((h) => ({ label: hourLabel(h.hour), value: h.count }));
    }
    return (range === 'week' ? o.attendance.week : o.attendance.month).map((d) => ({ label: dayName(d.date, range === 'week'), value: d.count }));
  }, [o, range]);

  const first = name.split(' ')[0] || '';
  const greet = o?.isToday === false ? 'Another day' : greeting();
  if (loading && !o) return <Screen title={first || 'Home'} subtitle={greet}><HomeSkeleton /></Screen>;
  if (!o) return <Screen title={first || 'Home'} subtitle={greet} onRefresh={reload}><LoadError message={error || 'Could not load the dashboard.'} onRetry={reload} /></Screen>;

  const k = o.kpis;
  const total = trend.reduce((n, p) => n + p.value, 0);
  const alerts = [
    { n: o.alerts.renewalsToConfirm ?? 0, icon: 'checkmark-done' as Icon, tone: colors.success, text: `${o.alerts.renewalsToConfirm} renewal payment${o.alerts.renewalsToConfirm === 1 ? '' : 's'} to confirm`, sub: 'Paid from the member app', go: () => router.push('/m/renewals'), action: 'Check' },
    { n: o.alerts.expiredThisMonth, icon: 'alert-circle' as Icon, tone: colors.danger, text: `${o.alerts.expiredThisMonth} membership${o.alerts.expiredThisMonth === 1 ? '' : 's'} expired`, sub: 'This month', go: () => router.push({ pathname: '/people', params: { filter: 'expired' } }), action: 'Take action' },
    { n: o.alerts.renewalsDue, icon: 'time' as Icon, tone: colors.warn, text: `${o.alerts.renewalsDue} renewal${o.alerts.renewalsDue === 1 ? '' : 's'} due`, sub: 'Next 7 days', go: () => router.push({ pathname: '/people', params: { filter: 'expiring' } }), action: 'Review' },
    { n: o.alerts.pendingOverdue, icon: 'card' as Icon, tone: colors.violet, text: `${o.alerts.pendingOverdue} pending payment${o.alerts.pendingOverdue === 1 ? '' : 's'} overdue`, sub: o.alerts.pendingOverdueAmount ? rupees(o.alerts.pendingOverdueAmount) : 'Overdue', go: () => router.push('/money'), action: 'Collect' },
    ...(o.modules.equipment ? [{ n: o.alerts.maintenanceDue, icon: 'construct' as Icon, tone: colors.muted, text: `${o.alerts.maintenanceDue} equipment service${o.alerts.maintenanceDue === 1 ? '' : 's'} due`, sub: 'Maintenance', go: () => router.push('/m/equipment'), action: 'View' }] : []),
  ].filter((a) => a.n > 0);

  const actions: { icon: Icon; label: string; go: () => void }[] = [
    { icon: 'person-add', label: 'Register Member', go: () => router.push('/m/member-form') },
    { icon: 'card', label: 'Collect Payment', go: () => router.push('/m/payment-new') },
    { icon: 'qr-code', label: 'Check-in', go: () => router.push(can('features:qrCheckIn') ? '/m/scan' : '/m/attendance') },
    { icon: 'refresh', label: 'Renew Membership', go: () => router.push({ pathname: '/people', params: { filter: 'expiring' } }) },
    can('features:whatsappReminders') ? { icon: 'logo-whatsapp', label: 'WhatsApp reminders', go: () => router.push('/m/remind') } : { icon: 'bar-chart', label: 'Reports', go: () => router.push('/m/reports') },
    can('features:announcements') ? { icon: 'megaphone', label: 'Announcement', go: () => router.push('/m/announcements') } : { icon: 'people', label: 'Members', go: () => router.push('/people') },
  ];

  return (
    <Screen title={first ? `${greet}, ${first}!` : greet} subtitle={o.branch?.name || (role === 'tenant-admin' && branchId ? branchName(branchId) : 'Your gym')} onRefresh={reload}>
      <BranchBar />

      {/* which day */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.card, borderRadius: 999, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 6, paddingVertical: 4 }}>
        <Pressable onPress={() => setOffset((x) => x - 1)} accessibilityRole="button" accessibilityLabel="Previous day" hitSlop={10} style={{ padding: 8 }}><Ionicons name="chevron-back" size={20} color={colors.ink} /></Pressable>
        <Pressable onPress={() => setOffset(0)} accessibilityRole="button" accessibilityLabel="Go to today"><Text style={{ color: colors.ink, fontWeight: '700' }}>{new Date(`${o.date}T12:00:00`).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}{o.isToday ? '' : '  ·  tap for today'}</Text></Pressable>
        <Pressable onPress={() => setOffset((x) => x + 1)} accessibilityRole="button" accessibilityLabel="Next day" hitSlop={10} style={{ padding: 8 }}><Ionicons name="chevron-forward" size={20} color={colors.ink} /></Pressable>
      </View>

      {/* key numbers */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingRight: 6 }} style={{ marginHorizontal: -20 }}>
        <View style={{ width: 8 }} />
        <KpiCard icon="calendar" tint={colors.violet} label={o.isToday ? "Today's check-ins" : 'Check-ins'} value={String(k.checkins.value)} change={k.checkins.changePct} hint={k.checkins.changePct === null ? 'No data to compare' : o.isToday ? 'vs same time yesterday' : 'vs the day before'} series={k.checkins.series.map((d) => d.count)} onPress={() => router.push('/m/attendance')} />
        <KpiCard icon="people" tint={colors.success} label="Currently inside" value={k.inside.value === null ? '—' : String(k.inside.value)} hint={k.inside.value === null ? 'Only for today' : '● Live'} onPress={() => router.push('/m/attendance')} />
        <KpiCard icon="person-add" tint={colors.info} label="New registrations" value={String(k.newMembers.value)} change={k.newMembers.changePct} hint="Last 7 days" series={k.newMembers.series.map((d) => d.count)} onPress={() => router.push('/people')} />
        <KpiCard icon="card" tint={colors.warn} label="Pending payments" value={rupees(k.pendingPayments.amount)} hint={`${k.pendingPayments.count} due${k.pendingPayments.overdueCount ? ` · ${k.pendingPayments.overdueCount} overdue` : ''}`} onPress={() => router.push('/money')} />
        <KpiCard icon="refresh" tint={colors.violet} label="Expiring memberships" value={String(k.expiring.count)} hint={`Next ${k.expiring.windowDays} days`} onPress={() => router.push({ pathname: '/people', params: { filter: 'expiring' } })} />
        <View style={{ width: 14 }} />
      </ScrollView>

      {/* how busy */}
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Text style={{ color: colors.ink, fontSize: 17, fontWeight: '800' }}>Attendance trend</Text>
          <Segmented value={range} onChange={setRange} options={[{ value: 'today', label: 'Today' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]} />
        </View>
        <Muted>{total} check-in{total === 1 ? '' : 's'}{o.attendance.peak && range === 'today' ? ` · busiest ${hourLabel(o.attendance.peak.hour)} (${o.attendance.peak.count})` : ''}</Muted>
        <TrendArea data={trend} empty={range === 'today' ? 'No check-ins yet today.' : 'No check-ins in this period.'} />
      </Card>

      {/* today's classes */}
      <Section title="Class schedule" />
      <Card>
        {!o.modules.classes ? <Empty text="Classes are switched off for your gym." /> : o.classes.length === 0 ? <Empty text="No classes scheduled for this day." /> : o.classes.map((c, i) => {
          const [tone, label] = CLASS_TONE[c.status];
          return (
            <Row key={c.id} icon="barbell" title={c.name}
              subtitle={`${clock(c.startAt)} – ${clock(c.endAt)} | ${[c.room, c.trainer].filter(Boolean).join(' · ') || 'No room set'}${c.capacity ? ` | ${c.booked}/${c.capacity} booked` : ''}`}
              right={<Pill label={label} tone={tone} />} last={i === o.classes.length - 1} />
          );
        })}
      </Card>

      {/* who just came in */}
      <Section title={o.isToday ? 'Live attendance' : 'Attendance'} action={<Pressable onPress={() => router.push('/m/attendance')} hitSlop={14} style={{ minHeight: 44, justifyContent: 'center' }}><Text style={{ color: colors.link, fontWeight: '700' }}>View all</Text></Pressable>} />
      <Card>
        {!o.modules.attendance ? <Empty text="Attendance is switched off for your gym." /> : o.feed.length === 0 ? <Empty text={o.isToday ? 'No check-ins yet today.' : 'No check-ins on this day.'} /> : o.feed.map((f, i) => {
          const [tone, label] = BADGE[f.badge];
          return (
            <View key={f.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderBottomWidth: i === o.feed.length - 1 ? 0 : 1, borderBottomColor: colors.line }}>
              <Initials name={f.name} size={40} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.ink, fontWeight: '700', fontSize: 15 }} numberOfLines={1}>{f.name}</Text>
                <Text style={{ color: colors.muted, fontSize: 12 }}>{f.checkOutAt ? `Checked out · ${clock(f.checkOutAt)}` : `Checked in · ${clock(f.checkInAt)}`}</Text>
              </View>
              <Pill label={label} tone={tone} />
            </View>
          );
        })}
      </Card>

      {/* what needs attention */}
      <Section title="Membership alerts" action={alerts.length ? <View style={{ backgroundColor: colors.danger, borderRadius: 999, minWidth: 22, paddingHorizontal: 6, paddingVertical: 2, alignItems: 'center' }}><Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>{alerts.length}</Text></View> : undefined} />
      <Card>
        {alerts.length === 0 ? <Empty text="All clear. Nothing needs attention." /> : alerts.map((a, i) => (
          <View key={a.text} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderBottomWidth: i === alerts.length - 1 ? 0 : 1, borderBottomColor: colors.line }}>
            <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: `${a.tone}22`, alignItems: 'center', justifyContent: 'center' }}><Ionicons name={a.icon} size={20} color={a.tone} /></View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.ink, fontWeight: '700', fontSize: 15 }} numberOfLines={1}>{a.text}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>{a.sub}</Text>
            </View>
            <Pressable onPress={a.go} accessibilityRole="button" accessibilityLabel={`${a.action}: ${a.text}`} style={{ backgroundColor: colors.surface2, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, minHeight: 36, justifyContent: 'center' }}>
              <Text style={{ color: colors.link, fontWeight: '700', fontSize: 13 }}>{a.action} →</Text>
            </Pressable>
          </View>
        ))}
      </Card>

      {/* shortcuts */}
      <Section title="Quick actions" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {actions.map((a) => (
          <Pressable key={a.label} onPress={a.go} accessibilityRole="button" style={({ pressed }) => ({ width: '30.5%', alignItems: 'center', gap: 8, paddingVertical: 16, paddingHorizontal: 4, backgroundColor: colors.card, borderRadius: 18, borderWidth: 1, borderColor: colors.line, opacity: pressed ? 0.8 : 1 })}>
            <Ionicons name={a.icon} size={24} color={colors.link} />
            <Text style={{ color: colors.ink, fontSize: 12, fontWeight: '600', textAlign: 'center' }} numberOfLines={2}>{a.label}</Text>
          </Pressable>
        ))}
      </View>

      {/* how each branch is doing */}
      <Section title="Branch performance" action={<Text style={{ color: colors.muted, fontSize: 12 }}>Visited in last 30 days</Text>} />
      <Card>
        {o.performance.length === 0 ? <Empty text="No branches yet." /> : o.performance.map((b, i) => (
          <View key={b.branchId} style={{ paddingVertical: 8, borderBottomWidth: i === o.performance.length - 1 ? 0 : 1, borderBottomColor: colors.line }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <Text style={{ color: o.branch?.id === b.branchId ? colors.link : colors.ink, fontWeight: '700', fontSize: 15 }}>{b.name}</Text>
              <Text style={{ color: colors.ink, fontWeight: '800' }}>{b.engagementPct}%{b.deltaPct !== 0 ? <Text style={{ color: b.deltaPct > 0 ? colors.success : colors.danger, fontSize: 12 }}>{`  ${b.deltaPct > 0 ? '↑' : '↓'} ${Math.abs(b.deltaPct)}%`}</Text> : null}</Text>
            </View>
            <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.surface2, marginTop: 6, overflow: 'hidden' }} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: b.engagementPct }}>
              <View style={{ height: 8, borderRadius: 4, width: `${Math.max(2, b.engagementPct)}%`, backgroundColor: colors.accent }} />
            </View>
            <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>{b.activeMembers} active member{b.activeMembers === 1 ? '' : 's'}</Text>
          </View>
        ))}
      </Card>

      {/* who is free */}
      <Section title="Trainer availability" action={<Pressable onPress={() => router.push('/m/trainers')} hitSlop={14} style={{ minHeight: 44, justifyContent: 'center' }}><Text style={{ color: colors.link, fontWeight: '700' }}>View all</Text></Pressable>} />
      <Card>
        {o.trainers.length === 0 ? <Empty text="No trainers yet." /> : o.trainers.slice(0, 6).map((t, i) => (
          <Row key={t.id} icon="person" title={t.name}
            subtitle={t.status === 'in-session' && t.busyUntil ? `Busy until ${clock(t.busyUntil)}` : t.nextAt ? `Next at ${clock(t.nextAt)}` : t.specialization || 'Trainer'}
            right={o.isToday ? <Pill label={t.status === 'in-session' ? 'In session' : 'Available'} tone={t.status === 'in-session' ? 'warn' : 'success'} /> : <Pill label={`${t.sessionsToday} session${t.sessionsToday === 1 ? '' : 's'}`} />}
            last={i === Math.min(o.trainers.length, 6) - 1} />
        ))}
      </Card>

      <Pressable onPress={() => router.push('/m/reports')} accessibilityRole="button" accessibilityLabel="View insights">
        <LinearGradient colors={['#2B1F8F', '#4B3AC4', '#6C5CE7']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ borderRadius: 22, padding: 20, gap: 8 }}>
          <Text style={{ color: '#fff', fontSize: 19, fontWeight: '800' }}>Keep your members strong &amp; engaged</Text>
          <Text style={{ color: 'rgba(255,255,255,0.8)', fontSize: 14 }}>See who is slipping away and who is thriving.</Text>
          <View style={{ alignSelf: 'flex-start', backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 16, paddingVertical: 9, marginTop: 4 }}><Text style={{ color: '#3B2FB0', fontWeight: '800' }}>View insights →</Text></View>
        </LinearGradient>
      </Pressable>

      {/* the owner's revenue and branch charts */}
      {role === 'tenant-admin' && !s && (
        <>
          <Section title="Business analytics" />
          <Card style={{ gap: 10 }}>
            <Muted>Money collected, new members and numbers for each branch.</Muted>
            <ErrorText>{analytics ? summaryError : null}</ErrorText>
            <Button title={analytics && summaryError ? 'Try again' : 'Show analytics'} kind="secondary" icon="bar-chart" busy={analytics && !summaryError}
              onPress={() => { if (analytics) void reloadSummary(); else setAnalytics(true); }} />
          </Card>
        </>
      )}
      {s?.collectionsByMonth && (
        <>
          <Section title="Business analytics" />
          <RevenueOverview scoped={scoped} branchId={branchId} />
          <Card><Muted>Last six months</Muted><BarChart data={s.collectionsByMonth.map((c) => ({ label: c.month, value: c.amount }))} format={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} /></Card>
        </>
      )}
      {s?.membersByMonth && (
        <>
          <Section title="New members, 6 months" />
          <Card><BarChart color={colors.violet} data={s.membersByMonth.map((c) => ({ label: c.month, value: c.count }))} /></Card>
        </>
      )}
      {s?.perBranch && !branchId && s.perBranch.length > 0 && (
        <>
          <Section title="Branches" action={<Text style={{ color: colors.muted, fontSize: 12 }}>Tap one to open it</Text>} />
          <Card>
            {s.perBranch.map((b, i) => (
              <Row key={b.branchId} icon="storefront" title={b.branchName} subtitle={`${b.activeMembers} active | ${b.trainerCount} trainers | ${b.equipmentCount} equipment`}
                onPress={() => { setBranchId(b.branchId); }} last={i === s.perBranch!.length - 1} />
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}
