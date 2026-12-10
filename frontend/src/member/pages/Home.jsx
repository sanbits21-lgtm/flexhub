import { Link } from 'react-router-dom';
import { memberApi } from '../api';
import { useMemberAuth } from '../MemberAuth';
import { useLoad } from '../useLoad';
import Avatar from '../Avatar';
import CrowdBlock from '../CrowdBlock';
import { Banner, Card, Hero, Icon, ICONS, LoadState, Loading, Muted, Pill, Row, Screen, Section, Stat } from '../ui';
import { cap, dayKey, dayLabel, daysUntil, fmtDate, fmtRange } from '../format';
import { renewalNudge } from '../renewalNudge';
import { LEVEL } from '../busy';

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

export default function Home() {
  const { can } = useMemberAuth();
  const showBusy = can('features:peakHours') && can('pages:attendance');
  const canRenew = can('features:memberRenewal') && can('features:upiPayments');
  const { data, error, stale, loading, reload } = useLoad('home', async () => {
    const [profile, summary, sessions, notices, busy] = await Promise.all([
      memberApi.get('/member-app/me').then((r) => r.data),
      memberApi.get('/dashboard/summary').then((r) => r.data),
      memberApi.get('/member-app/sessions').then((r) => r.data).catch(() => null),
      memberApi.get('/member-app/notices').then((r) => r.data).catch(() => null),
      showBusy ? memberApi.get('/member-app/busy').then((r) => r.data).catch(() => null) : null,
    ]);
    return { profile, summary, sessions, notices, busy };
  });

  if (loading) return <Loading />;
  const { profile, summary, sessions, notices, busy } = data || {};
  const level = busy?.now?.level;
  const left = daysUntil(summary?.membershipEnd);
  const expired = summary?.membershipStatus === 'expired' || (left !== null && left < 0);
  const nudge = summary ? renewalNudge({ end: summary.membershipEnd, status: summary.membershipStatus }, Date.now(), { inApp: canRenew }) : null;
  const incomplete = profile && (!profile.fitnessGoal || !profile.weightKg || !profile.heightCm);

  const now = Date.now();
  const next = [
    ...(sessions?.training ?? []).filter((s) => s.status === 'scheduled' && new Date(s.startAt).getTime() > now)
      .map((s) => ({ id: s._id, title: s.trainerName ? `Training with ${s.trainerName}` : 'Personal training', startAt: s.startAt, endAt: s.endAt })),
    ...(sessions?.classes ?? []).map((c) => ({ id: c._id, title: c.name, startAt: c.startAt, endAt: c.endAt })),
  ].sort((a, b) => a.startAt.localeCompare(b.startAt))[0];

  return (
    <Screen
      title={profile ? profile.name.split(' ')[0] : 'Today'}
      subtitle={greeting()}
      right={profile ? <Avatar memberId={profile._id} hasPhoto={profile.hasPhoto} name={profile.name} size={52} /> : null}
    >
      <LoadState error={error} stale={stale} onRetry={reload} />

      <CrowdBlock busy={busy} stale={stale} />

      {(can('features:qrCheckIn') || can('features:geoCheckIn')) && (
        <Link to="/member/pass" className="flex min-h-[4.25rem] items-center justify-center gap-3 rounded-3xl bg-gray-900 text-lg font-semibold text-white dark:bg-accent dark:text-accent-ink">
          <Icon d={ICONS.qr} className="h-6 w-6" />{can('features:qrCheckIn') ? 'Show my pass' : 'Check in'}
        </Link>
      )}

      {summary && !busy?.enoughData && (
        <Hero
          label="Membership"
          value={expired ? 'Expired' : left === null ? 'No plan' : `${left} days`}
          caption={summary.membershipEnd ? `${expired ? 'Ended' : 'Renews'} ${fmtDate(summary.membershipEnd)}` : 'Ask the front desk to add a plan'}
        />
      )}

      <div className="grid grid-cols-2 gap-3">
        <Stat label="Visits this month" value={summary?.attendanceThisMonth ?? 0} />
        {busy?.enoughData
          ? <Stat label="Membership" value={expired ? 'Expired' : left === null ? 'No plan' : `${left} days`} tone={expired ? 'danger' : undefined} hint={summary?.membershipEnd ? `${expired ? 'Ended' : 'Renews'} ${fmtDate(summary.membershipEnd)}` : 'Ask the front desk'} />
          : <Stat label="Status" value={cap(expired ? 'expired' : summary?.membershipStatus ?? '-')} tone={expired ? 'danger' : 'success'} hint={profile?.memberCode} />}
      </div>

      {nudge && (canRenew
        ? <Link to="/member/renew" className="block"><Banner tone="warn">{nudge.text}</Banner></Link>
        : <Banner tone="warn">{nudge.text}</Banner>)}

      {notices?.items?.length > 0 && (
        <Link to="/member/notices" className="block">
          <Card className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">Notices</p>
              <p className="truncate font-semibold text-gray-900 dark:text-gray-100">{notices.items[0].title}</p>
            </div>
            {notices.unread > 0 && <span className="shrink-0 rounded-full bg-accent-strong dark:bg-accent px-2.5 py-0.5 text-xs font-bold text-white dark:text-accent-ink">{notices.unread} new</span>}
          </Card>
        </Link>
      )}

      <Section title="Up next" />
      <Card>
        {next ? (
          <Row to="/member/sessions" last icon={<Icon d={ICONS.calendar} />} title={next.title} subtitle={`${dayLabel(dayKey(next.startAt))}, ${fmtRange(next.startAt, next.endAt)}`} />
        ) : (
          <Muted>Nothing booked. Your trainer or the front desk can schedule a session.</Muted>
        )}
      </Card>

      <Section title="Quick actions" />
      <Card className="py-1">
        {showBusy && (
          <Row to="/member/busy" icon={<Icon d={ICONS.chart} />} title="Busy times" subtitle={level && !stale ? `Right now: ${LEVEL[level].text.toLowerCase()}` : 'See when the gym is quieter'} />
        )}
        {canRenew && <Row to="/member/renew" icon={<Icon d={ICONS.receipt} />} title="Renew membership" subtitle="Pay by UPI from your phone" />}
        {(can('features:qrCheckIn') || can('features:geoCheckIn')) && (
          <Row to="/member/pass" icon={<Icon d={ICONS.qr} />} title={can('features:qrCheckIn') ? 'My pass' : 'Check in'} subtitle={can('features:geoCheckIn') ? 'Show your pass, or tap when you arrive' : 'Show this at the front desk'} />
        )}
        <Row to="/member/workout" icon={<Icon d={ICONS.barbell} />} title="Today's workout" subtitle="See or make a workout plan" />
        <Row to="/member/diet" icon={<Icon d={ICONS.nutrition} />} title="Meal plan" subtitle="Calories and meals for your goal" />
        <Row to="/member/progress" icon={<Icon d={ICONS.chart} />} title="Progress & badges" subtitle="Your weight, streaks and milestones" />
        <Row to="/member/gym" icon={<Icon d={ICONS.gym} />} title="Trainers & equipment" subtitle={can('features:ratings') ? 'What your gym offers, and rate it' : 'What your gym offers'} last={!can('features:memberPayments')} />
        {can('features:memberPayments') && <Row to="/member/payments" icon={<Icon d={ICONS.receipt} />} title="Payment history" subtitle="Your receipts" last />}
      </Card>

      {incomplete && (
        <Link to="/member/profile" className="block">
          <Card className="border-2 border-accent flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-bold text-gray-900 dark:text-gray-100">Get plans that fit you</p>
              <Muted>Add your goal, weight and height.</Muted>
            </div>
            <Pill tone="accent">2 min</Pill>
          </Card>
        </Link>
      )}
    </Screen>
  );
}
