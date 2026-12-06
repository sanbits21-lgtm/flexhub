import { useEffect, useState } from 'react';
import { BarChart3, Building2, CalendarCheck, CreditCard, Dumbbell, IndianRupee, QrCode, UserPlus, Users, Activity } from 'lucide-react';
import { branchesAPI, dashboardAPI, paymentsAPI } from '../../services/api';
import StatCard from '../../components/StatCard';
import Widget from '../../components/Widget';
import DataTable from '../../components/DataTable';
import BarChartCard from '../../components/BarChartCard';
import { MembershipDonut, PlansTrending, QuickActions, SportsActivities, UpcomingBookings, UpgradeCard } from '../../components/DashboardCards';
import { useAuth } from '../../context/AuthContext';
import { DashboardFrame, useExpiryTiles, paymentColumns } from './shared';
import BranchOverview from './BranchOverview';
import RevenueOverview from '../../components/RevenueOverview';

function TenantAnalytics({ data, reload }) {
  const { subscription } = useAuth();
  const trialing = !!subscription?.onTrial && !subscription.trialExpired;
  const [branchId, setBranchId] = useState('');
  const [branchSummary, setBranchSummary] = useState(null);
  const [payments, setPayments] = useState([]);
  const [renewals, setRenewals] = useState(0); // a renewal adds money: the revenue chart asks again

  const loadDetail = () => Promise.all([
    branchId ? dashboardAPI.summary(branchId) : Promise.resolve(null),
    paymentsAPI.list(branchId ? { branchId, limit: 100 } : { limit: 100 }),
  ]).then(([sumRes, payRes]) => {
    setBranchSummary(sumRes ? sumRes.data : null);
    setPayments(payRes.data.payments);
  });
  useEffect(() => { loadDetail(); }, [branchId]);

  // A renewal moves the member out of the Expired/Expiring lists, so the overall summary
  // and any drilled-into branch summary both need re-fetching.
  const handleRenewed = () => { reload(); loadDetail(); setRenewals((n) => n + 1); };

  const view = branchSummary || data;
  const branchRow = data.perBranch?.find((b) => b.branchId === branchId);
  const branchName = (id) => data.perBranch?.find((b) => b.branchId === id)?.branchName || '—';
  const checkins = (view.attendanceTrend || []).map((d) => ({ day: d._id.slice(5), count: d.count }));

  const joins = (view.membersByMonth || []).map((d) => d.count);
  const collected = (view.collectionsByMonth || []).map((d) => d.amount);
  const totalMembers = branchRow ? branchRow.totalMembers : (data.perBranch || []).reduce((s, b) => s + (b.totalMembers || 0), 0);

  const branchFilter = (
    <div className="flex items-center gap-2">
      <label className="text-sm text-gray-500 dark:text-gray-400">Branch</label>
      <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className="rounded-xl border px-3 py-1.5 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100">
        <option value="">All branches</option>
        {(data.perBranch || []).map((b) => <option key={b.branchId} value={b.branchId}>{b.branchName}</option>)}
      </select>
    </div>
  );

  const kpi = (id, title, node) => ({ id, title, node });
  const kpis = [
    kpi('total', 'Total members', <StatCard label="Total members" value={totalMembers.toLocaleString('en-IN')} series={joins} />),
    kpi('bookings', 'Bookings this month', <StatCard label="Bookings this month" value={(view.bookingsThisMonth ?? 0).toLocaleString('en-IN')} series={(view.bookingsByMonth || []).map((d) => d.count)} />),
    kpi('revenue', 'Revenue this month', <StatCard label="Revenue this month" value={`₹${Number(view.revenueThisMonth || 0).toLocaleString('en-IN')}`} series={collected} />),
    branchRow
      ? kpi('equipment', 'Equipment', <StatCard label="Equipment" value={branchRow.equipmentCount} hint={`${branchRow.trainerCount} trainer${branchRow.trainerCount === 1 ? '' : 's'}`} />)
      : kpi('branches', 'Active branches', <StatCard label="Active branches" value={data.branchCount ?? 0} />),
  ];

  const { expiringNode, expiredNode, modal } = useExpiryTiles({
    expiring: view.expiringSoonMembers || [],
    expired: view.expiredMembers || [],
    branchNameFor: branchRow ? null : branchName,
    onRenewed: handleRenewed,
  });

  const tiles = [
    { id: 'collections-chart', title: 'Revenue overview', span: trialing ? 'lg:col-span-5' : 'lg:col-span-7', node: <RevenueOverview branchId={branchId} refreshKey={renewals} /> },
    { id: 'bookings', title: 'Upcoming bookings', span: trialing ? 'lg:col-span-4' : 'lg:col-span-5', node: <UpcomingBookings sessions={view.upcomingSessions || []} /> },
    ...(trialing ? [{ id: 'upgrade', title: 'Upgrade', span: 'lg:col-span-3', node: <UpgradeCard daysLeft={subscription.daysLeft} /> }] : []),
    { id: 'membership', title: 'Membership', span: 'lg:col-span-4', node: <MembershipDonut active={view.activeMembers || 0} total={totalMembers} /> },
    { id: 'activities', title: 'Sports activities', span: 'lg:col-span-4', node: <SportsActivities activities={view.activities || []} /> },
    { id: 'quick', title: 'Quick actions', span: 'lg:col-span-4', node: (
      <QuickActions actions={[
        { label: 'Add Member', to: '/members?add=1', icon: UserPlus },
        { label: 'Record Payment', to: '/payments', icon: CreditCard },
        { label: 'View Reports', to: '/reports', icon: BarChart3 },
        { label: 'Member App QR', to: '/member-app-qr', icon: QrCode },
      ]} />
    ) },
    { id: 'plans-trending', title: 'Plans trending', span: 'lg:col-span-6', node: <PlansTrending plans={view.plansTrending || []} /> },
    { id: 'members-chart', title: 'Members joining, monthly', span: 'lg:col-span-6', node: <BarChartCard fill title="Members joining, monthly" data={view.membersByMonth || []} dataKey="count" /> },
    { id: 'checkins-chart', title: 'Check-ins, last 7 days', span: 'lg:col-span-4', node: <BarChartCard fill title="Check-ins, last 7 days" data={checkins} dataKey="count" xKey="day" /> },
    { id: 'branches', title: 'Branches', span: 'lg:col-span-4', node: (
      <Widget title="Branches" icon={Building2}>
        <DataTable
          tableId="dash.ta.branches"
          embedded
          rowKey="branchId"
          rows={data.perBranch || []}
          columns={[
            { key: 'branchName', label: 'Branch', render: (r) => (
              <button onClick={() => setBranchId(r.branchId)} className="hover:underline text-left">{r.branchName}</button>
            ) },
            { key: 'activeMembers', label: 'Active' },
            { key: 'trainerCount', label: 'Trainers' },
            { key: 'equipmentCount', label: 'Equip.' },
          ]}
        />
      </Widget>
    ) },
    { id: 'collections', title: 'Collections', span: 'lg:col-span-4', node: (
      <Widget title={`Collections ${branchId ? '' : '(all branches)'}`} icon={Activity}>
        <DataTable tableId="dash.ta.collections" embedded rows={payments} columns={paymentColumns} />
      </Widget>
    ) },
    { id: 'expiring', title: 'Expiring soon', span: 'lg:col-span-6', node: expiringNode },
    { id: 'expired', title: 'Expired', span: 'lg:col-span-6', node: expiredNode },
  ];

  return (
    <>
      <DashboardFrame title="Business analytics" subtitle="Revenue, plans, bookings and how each branch is doing." layoutId="tenant-admin-v4" actions={branchFilter} kpis={kpis} tiles={tiles} cta={{ to: '/reports', label: 'View Reports' }} />
      {modal}
    </>
  );
}

// The owner opens on the business analytics (revenue, plans and per-branch numbers); the overview, the same screen a branch manager has
// (for the whole gym or one branch), is the first tab. The analytics are fetched when that tab is on screen.
export default function TenantAdminDashboard() {
  const [tab, setTab] = useState('analytics');
  const [branches, setBranches] = useState([]);
  const [data, setData] = useState(null);

  useEffect(() => {
    branchesAPI.list().then((res) => setBranches(res.data.filter((b) => b.isActive !== false).sort((a, b) => a.name.localeCompare(b.name)))).catch(() => {});
  }, []);
  const loadSummary = () => dashboardAPI.summary().then((res) => setData(res.data));
  useEffect(() => { if (tab === 'analytics') loadSummary(); }, [tab]);

  return (
    <div>
      <div className="mx-auto w-full max-w-[1440px] px-4 pt-4 md:px-6">
      <div role="tablist" aria-label="Dashboard view" className="inline-flex gap-1 rounded-lg border border-gray-200 bg-gray-100 p-1 dark:border-gray-600 dark:bg-gray-800">
        {[['overview', 'Overview'], ['analytics', 'Business analytics']].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${tab === k ? 'bg-accent-strong text-white dark:bg-accent dark:text-accent-ink' : 'text-gray-600 dark:text-gray-300'}`}>{l}</button>
        ))}
      </div>
      </div>
      {tab === 'overview' && <BranchOverview branches={branches} showBranchPicker />}
      {tab === 'analytics' && (data ? <TenantAnalytics data={data} reload={loadSummary} /> : <div className="p-6 text-gray-500 dark:text-gray-400">Loading...</div>)}
    </div>
  );
}
