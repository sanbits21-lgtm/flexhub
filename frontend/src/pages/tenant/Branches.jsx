import { phoneProps } from '../../utils/phone';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { branchesAPI, dashboardAPI, membershipPlansAPI, staffAPI } from '../../services/api';
import DataTable from '../../components/DataTable';
import Modal from '../../components/Modal';
import PlanChecklist from '../../components/PlanChecklist';
import BranchLocationField from '../../components/BranchLocationField';
import TempPasswordDialog from '../../components/TempPasswordDialog';
import ListToolbar, { fieldClass, matches, primaryBtn, toolBtn } from '../../components/ListToolbar';

const emptyForm = { name: '', phone: '', timezone: 'Asia/Kolkata', capacity: '', location: null };
// Does this plan apply at the branch? No branches listed means every branch (a branch being added has no id yet).
const offersAt = (plan, branchId) => !(plan.branchIds || []).length || (branchId && plan.branchIds.includes(branchId));
const emptyManagerForm = { name: '', email: '', phone: '', password: '' };
const errorMessage = (err) => err?.response?.data?.message || err?.message || 'Something went wrong. Please try again.';

export default function Branches() {
  const [branches, setBranches] = useState(null);
  const [metrics, setMetrics] = useState({});
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [plans, setPlans] = useState(null); // the active plans, for the checklist
  const [chosen, setChosen] = useState(new Set()); // plan ids ticked in the open branch form
  const [editing, setEditing] = useState(null); // the branch being edited
  const [managersOf, setManagersOf] = useState(null); // the branch whose managers can be helped with a password
  const [managerFor, setManagerFor] = useState(null); // the branch a manager is being added to
  const [managerForm, setManagerForm] = useState(emptyManagerForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = () => {
    branchesAPI.list().then((res) => setBranches(res.data));
    membershipPlansAPI.list().then((res) => setPlans((res.data.data || res.data.plans || res.data).filter((p) => p.isActive)));
    dashboardAPI.branches().then((res) => {
      const byBranch = {};
      (res.data.perBranch || []).forEach((b) => { byBranch[b.branchId] = b; });
      setMetrics(byBranch);
    });
  };
  useEffect(() => { load(); }, []);

  const submit = (action, done) => async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await action();
      done();
      load();
    } catch (err) {
      // Swallowing this left the popup open with no explanation (duplicate email, weak password).
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const planIds = () => [...chosen];
  const handleCreate = submit(() => branchesAPI.create({ ...form, planIds: planIds() }), () => { setForm(emptyForm); setShowAdd(false); });
  const handleEdit = submit(() => branchesAPI.update(editing._id, { name: form.name, phone: form.phone, capacity: form.capacity === '' ? undefined : Number(form.capacity), location: form.location, planIds: planIds() }), () => setEditing(null));
  const handleCreateManager = submit(() => branchesAPI.createManager(managerFor._id, managerForm), () => { setManagerForm(emptyManagerForm); setManagerFor(null); });

  const openAdd = () => { setForm(emptyForm); setChosen(new Set((plans || []).filter((p) => offersAt(p, null)).map((p) => p._id))); setError(''); setShowAdd(true); };
  const openEdit = (branch) => {
    setForm({ name: branch.name, phone: branch.phone || '', timezone: branch.timezone || 'Asia/Kolkata', capacity: branch.capacity ?? '', location: Number.isFinite(branch.location?.lat) ? { lat: branch.location.lat, lng: branch.location.lng, radiusM: branch.location.radiusM || 100 } : null });
    setChosen(new Set((plans || []).filter((p) => offersAt(p, branch._id)).map((p) => p._id)));
    setError('');
    setEditing(branch);
  };
  const togglePlan = (id) => setChosen((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const openManager = (branch) => { setManagerForm(emptyManagerForm); setError(''); setManagerFor(branch); };

  const rows = (branches || []).filter((b) => matches(search, b.name, b.phone));

  return (
    <div className="p-4 sm:p-6 space-y-4">
      <ListToolbar
        title="Branches"
        count={branches ? rows.length : null}
        addLabel="Add Branch"
        onAdd={openAdd}
        search={search}
        onSearch={setSearch}
        searchPlaceholder="Search branches"
        onClearAll={() => setSearch('')}
      />

      {branches === null ? (
        <p className="text-center text-sm text-gray-500 dark:text-gray-400 py-8">Loading branches...</p>
      ) : (
        <DataTable tableId="branches"
          columns={[
            { key: 'name', label: 'Name' },
            { key: 'phone', label: 'Phone', render: (r) => r.phone || '—' },
            { key: 'capacity', label: 'Capacity', render: (r) => r.capacity ?? '—', hideOnMobile: true },
            { key: 'activeMembers', label: 'Active Members', render: (r) => metrics[r._id]?.activeMembers ?? '—' },
            { key: 'totalMembers', label: 'Total Members', render: (r) => metrics[r._id]?.totalMembers ?? '—' },
            { key: 'equipmentCount', label: 'Equipment', render: (r) => metrics[r._id]?.equipmentCount ?? '—' },
            { key: 'trainerCount', label: 'Trainers', render: (r) => metrics[r._id]?.trainerCount ?? '—' },
            {
              key: 'view', label: 'View', render: (r) => {
                const q = `branchId=${r._id}&branchName=${encodeURIComponent(r.name)}`;
                return (
                  <div className="flex gap-3">
                    <Link to={`/members?${q}`} className="font-medium text-accent-strong hover:underline dark:font-normal dark:text-blue-400">Members</Link>
                    <Link to={`/equipment?${q}`} className="font-medium text-accent-strong hover:underline dark:font-normal dark:text-blue-400">Equipment</Link>
                    <Link to={`/trainers?${q}`} className="font-medium text-accent-strong hover:underline dark:font-normal dark:text-blue-400">Trainers</Link>
                  </div>
                );
              },
            },
            {
              key: 'actions', label: 'Actions', render: (r) => (
                <div className="flex gap-3 whitespace-nowrap">
                  <button onClick={() => openEdit(r)} className="font-medium text-accent-strong hover:underline dark:font-normal dark:text-blue-400">Edit</button>
                  <button onClick={() => openManager(r)} className="font-medium text-accent-strong hover:underline dark:font-normal dark:text-blue-400">+ Add Manager</button>
                  <button onClick={() => setManagersOf(r)} className="font-medium text-accent-strong hover:underline dark:font-normal dark:text-blue-400">Managers</button>
                </div>
              ),
            },
          ]}
          rows={rows}
        />
      )}

      <Modal open={showAdd} onClose={() => setShowAdd(false)} title="Add Branch">
        <form onSubmit={handleCreate} className="space-y-3">
          {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <input placeholder="Branch name" aria-label="Branch name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required className={fieldClass} />
          <input {...phoneProps} placeholder="Phone" aria-label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={fieldClass} />
          <input placeholder="Capacity (optional)" aria-label="Capacity" type="number" min="1" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} className={fieldClass} />
          <BranchLocationField value={form.location} onChange={(location) => setForm({ ...form, location })} />
          <PlanChecklist plans={plans} selected={chosen} onToggle={togglePlan} />
          <div className="flex gap-2 pt-1">
            <button type="submit" disabled={saving} className={primaryBtn}>{saving ? 'Saving...' : 'Add Branch'}</button>
            <button type="button" onClick={() => setShowAdd(false)} className={toolBtn}>Cancel</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={`Edit branch: ${editing?.name || ''}`}>
        <form onSubmit={handleEdit} className="space-y-3">
          {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <input placeholder="Branch name" aria-label="Branch name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required className={fieldClass} />
          <input {...phoneProps} placeholder="Phone" aria-label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={fieldClass} />
          <input placeholder="Capacity (optional)" aria-label="Capacity" type="number" min="1" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} className={fieldClass} />
          <BranchLocationField value={form.location} onChange={(location) => setForm({ ...form, location })} />
          <PlanChecklist plans={plans} selected={chosen} onToggle={togglePlan} />
          <div className="flex gap-2 pt-1">
            <button type="submit" disabled={saving} className={primaryBtn}>{saving ? 'Saving...' : 'Save Changes'}</button>
            <button type="button" onClick={() => setEditing(null)} className={toolBtn}>Cancel</button>
          </div>
        </form>
      </Modal>

      <TempPasswordDialog
        open={!!managersOf}
        onClose={() => setManagersOf(null)}
        title={`Managers: ${managersOf?.name || ''}`}
        intro="If a manager forgot their password or cannot use their email, create a temporary password and give it to them in person."
        load={async () => (await staffAPI.list({ role: 'branch-manager', branchId: managersOf._id })).data.map((m) => ({ ...m, hint: m.phone }))}
        reset={(id) => staffAPI.resetPassword(id)}
      />

      <Modal open={!!managerFor} onClose={() => setManagerFor(null)} title={`New manager: ${managerFor?.name || ''}`}>
        <form onSubmit={handleCreateManager} className="space-y-3">
          {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <input placeholder="Name" aria-label="Name" value={managerForm.name} onChange={(e) => setManagerForm({ ...managerForm, name: e.target.value })} required className={fieldClass} />
          <input placeholder="Email" aria-label="Email" type="email" value={managerForm.email} onChange={(e) => setManagerForm({ ...managerForm, email: e.target.value })} required className={fieldClass} />
          <input {...phoneProps} placeholder="Phone" aria-label="Phone" value={managerForm.phone} onChange={(e) => setManagerForm({ ...managerForm, phone: e.target.value })} required className={fieldClass} />
          <input placeholder="Password" aria-label="Password" type="password" autoComplete="new-password" value={managerForm.password} onChange={(e) => setManagerForm({ ...managerForm, password: e.target.value })} required className={fieldClass} />
          <div className="flex gap-2 pt-1">
            <button type="submit" disabled={saving} className={primaryBtn}>{saving ? 'Creating...' : 'Create'}</button>
            <button type="button" onClick={() => setManagerFor(null)} className={toolBtn}>Cancel</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
