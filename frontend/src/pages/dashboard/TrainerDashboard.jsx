import { useEffect, useState } from 'react';
import { attendanceAPI, membersAPI } from '../../services/api';
import StatCard from '../../components/StatCard';
import Widget from '../../components/Widget';
import DataTable from '../../components/DataTable';
import MemberPlansModal from '../../components/MemberPlansModal';
import { DashboardFrame, checkinColumns, formatDate, orEmpty } from './shared';

export default function TrainerDashboard({ data }) {
  const [members, setMembers] = useState([]);
  const [checkins, setCheckins] = useState([]);

  useEffect(() => {
    membersAPI.list({ limit: 200 }).then((r) => setMembers(r.data.members));
    orEmpty(attendanceAPI.list({ limit: 50 }), []).then((r) => setCheckins(r.data));
  }, []);

  const [plansFor, setPlansFor] = useState(null);

  const lowIds = new Set((data.lowAttendanceMemberIds || []).map(String));
  const needsAttention = members.filter((m) => lowIds.has(String(m._id)));

  const stat = (id, label, value) => ({ id, title: label, node: <StatCard compact label={label} value={value} /> });
  const kpis = [
    stat('assigned', 'Assigned members', data.assignedMemberCount),
    stat('low-attendance', 'Low attendance', lowIds.size),
  ];

  const tiles = [
    { id: 'attention', title: 'Needs attention', span: 'lg:col-span-12', node: (
      <section className="pulse-block flex h-full flex-col gap-4 p-5 md:p-7" aria-label="Members to check in on">
        <div>
          <h2 className="font-headline text-3xl font-bold leading-tight tracking-tight md:text-4xl">
            {lowIds.size ? `${lowIds.size} ${lowIds.size === 1 ? 'member needs' : 'members need'} a nudge` : 'Everyone is showing up'}
          </h2>
          <p className="mt-1 text-sm font-medium">{lowIds.size ? 'Under 3 visits in the last 14 days.' : 'All your members came at least 3 times in the last 14 days.'}</p>
        </div>
        {needsAttention.length > 0 && (
          <ul className="grid max-h-80 grid-cols-1 gap-2 overflow-y-auto md:grid-cols-2 xl:grid-cols-3">
            {needsAttention.map((m) => (
              <li key={m._id} className="flex items-center gap-2 rounded-2xl bg-white p-3 text-gray-900 dark:bg-gray-900 dark:text-gray-100">
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">{m.name}</span>
                {m.phone && <a href={`tel:${m.phone}`} className="inline-flex h-10 items-center rounded-xl border border-gray-300 px-3 text-sm font-medium dark:border-gray-600">Call</a>}
                <button type="button" onClick={() => setPlansFor(m)} className="inline-flex h-10 items-center rounded-xl bg-accent-strong px-3 text-sm font-semibold text-white dark:bg-accent dark:text-accent-ink">Plans</button>
              </li>
            ))}
          </ul>
        )}
      </section>
    ) },
    { id: 'members', title: 'My members', span: 'lg:col-span-8 lg:row-span-2', node: (
      <Widget title="My members">
        <DataTable
          tableId="dash.trainer.members"
          embedded
          rows={members}
          columns={[
            { key: 'memberCode', label: 'Code' },
            { key: 'name', label: 'Name' },
            { key: 'membershipStatus', label: 'Status' },
            { key: 'membershipEnd', label: 'Ends', render: (r) => formatDate(r.membershipEnd) },
            { key: 'attention', label: '', render: (r) => (lowIds.has(String(r._id)) ? <span className="text-amber-600 dark:text-amber-400">Low attendance</span> : null) },
          ]}
        />
      </Widget>
    ) },
    { id: 'checkins', title: 'Recent check-ins', span: 'lg:col-span-4', node: (
      <Widget title="Recent check-ins">
        <DataTable tableId="dash.trainer.checkins" embedded rows={checkins} columns={checkinColumns} />
      </Widget>
    ) },
  ];

  return (
    <>
      <DashboardFrame title="Today" subtitle="Who needs you, your members, and the latest check-ins." layoutId="trainer" kpis={kpis} tiles={tiles} />
      <MemberPlansModal open={!!plansFor} member={plansFor} onClose={() => setPlansFor(null)} />
    </>
  );
}