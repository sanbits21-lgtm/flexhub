import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { dashboardAPI } from '../services/api';
import TenantAdminDashboard from './dashboard/TenantAdminDashboard';
import BranchManagerDashboard from './dashboard/BranchManagerDashboard';
import TrainerDashboard from './dashboard/TrainerDashboard';
import PlatformDashboardView from './dashboard/PlatformDashboardView';

// One screen per role, each laid out to fit the viewport (see DashboardFrame). This file only owns the role dispatch.
// The owner's and the branch manager's dashboards open on the overview, which fetches its own numbers. Only the other roles
// need the summary first; asking for it for everyone made those two wait for a much heavier answer they do not show.
const SUMMARY_VIEWS = {
  'super-admin': PlatformDashboardView,
  'platform-admin': PlatformDashboardView,
  trainer: TrainerDashboard,
};

function SummaryDashboard({ View }) {
  const [data, setData] = useState(null);

  const load = () => dashboardAPI.summary().then((res) => setData(res.data));
  useEffect(() => { load(); }, []);

  if (!data) return <div className="p-6 text-gray-500 dark:text-gray-400">Loading...</div>;
  return <View data={data} reload={load} />;
}

export default function Dashboard() {
  const { user } = useAuth();
  if (user.role === 'tenant-admin') return <TenantAdminDashboard />;
  if (user.role === 'branch-manager') return <BranchManagerDashboard />;
  const View = SUMMARY_VIEWS[user.role];
  if (!View) return <div className="p-6 text-gray-500 dark:text-gray-400">No dashboard for this role.</div>;
  return <SummaryDashboard View={View} />;
}
