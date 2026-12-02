import { useEffect, useState } from 'react';
import { membersAPI } from '../../services/api';
import DataTable from '../../components/DataTable';
import MemberPlansModal from '../../components/MemberPlansModal';
import SendPlanModal from '../../components/SendPlanModal';

export default function MyMembers() {
  const [members, setMembers] = useState([]);
  const [plansMember, setPlansMember] = useState(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    membersAPI.list({}).then((res) => setMembers(res.data.members));
  }, []);

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-gray-900 dark:text-gray-100">My Members</h1>
        <button type="button" onClick={() => setSending(true)} className="rounded-xl bg-accent-strong px-4 py-2 text-sm font-medium text-white dark:bg-accent dark:text-accent-ink">Send a plan to several members</button>
      </div>
      <DataTable tableId="trainer.myMembers"
        columns={[
          { key: 'memberCode', label: 'Code' },
          { key: 'name', label: 'Name' },
          { key: 'membershipStatus', label: 'Status' },
          {
            key: 'actions',
            label: 'Actions',
            render: (row) => (
              <button onClick={() => setPlansMember(row)} className="font-medium text-accent-strong hover:underline dark:font-normal dark:text-purple-400">Workout & diet plans</button>
            ),
          },
        ]}
        rows={members}
      />
      <MemberPlansModal open={!!plansMember} member={plansMember} onClose={() => setPlansMember(null)} />
      <SendPlanModal open={sending} onClose={() => setSending(false)} />
    </div>
  );
}
