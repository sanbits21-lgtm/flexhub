import { useEffect, useMemo, useRef, useState, Suspense, lazy } from 'react';
import { useSearchParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { useAuth } from '../../context/AuthContext';
import { useFeature } from '../../hooks/useFeature';
import { membersAPI, branchesAPI, membershipPlansAPI, paymentsAPI, staffAPI, tenantSettingsAPI } from '../../services/api';
import DataTable from '../../components/DataTable';
import Modal from '../../components/Modal';
import { phoneProps } from '../../utils/phone';
import WelcomeCard from '../../components/WelcomeCard';
import WhatsAppRemindModal from '../../components/WhatsAppRemindModal';
import { needsReminder, renewalMessage } from '../../utils/renewalReminder';
import { whatsappLink } from '../../utils/welcomeCard';
import MemberPhoto from '../../components/MemberPhoto';
import { fmtDate } from '../../utils/receipt';
import PaymentReceipt from '../../components/PaymentReceipt';
import LoadBoundary from '../../components/LoadBoundary';
import RenewMembershipModal from '../../components/RenewMembershipModal';
import MemberPlansModal from '../../components/MemberPlansModal';
import SendPlanModal from '../../components/SendPlanModal';
import { accountForBranch, buildUpiLink } from '../../utils/upi';
import { addPlanMonths } from '../../utils/planDuration';
import CustomFieldInputs from '../../components/CustomFieldInputs';
import { formatFieldValue, payloadFromForm, toInputValue } from '../../utils/memberFields';

// Bulk upload brings the spreadsheet reader with it, which is large: fetched the first time someone opens it.
const BulkUploadMembersModal = lazy(() => import('../../components/BulkUploadMembersModal'));

const todayStr = () => new Date().toISOString().slice(0, 10);


const getEmptyForm = () => ({
  name: '', email: '', phone: '', dob: '', gender: '', branchId: '',
  membershipPlanId: '', membershipStart: todayStr(), discountPercent: '', assignedTrainerId: '', paymentMethod: 'cash',
  amount: '', emergencyContactName: '', emergencyContactPhone: '', customFields: {},
});

// "This number is already used by Asha Rao (GYM-ABC) and Ravi Kumar (GYM-DEF)."
const duplicatePhoneMessage = (matches) => `This phone number is already used by ${matches.map((m) => `${m.name} (${m.memberCode})`).join(' and ')}.`;

// Server messages are the useful ones here (duplicate email, plan not found, field-level
// validation), so surface those and only fall back to a generic line.
const errorMessage = (err) => err?.response?.data?.message || err?.message || 'Something went wrong. Please try again.';

// No membershipPlanId here — changing plans is a renewal (RenewMembershipModal), not a
// plain edit, since a plan change also has to move membershipEnd and record a payment.
const emptyEditForm = {
  name: '', phone: '', email: '', dob: '', gender: '', membershipStatus: 'active', isActive: true, assignedTrainerId: '', customFields: {},
};

const inputClass = 'border rounded px-2 py-1 dark:bg-gray-900 dark:border-gray-600 dark:text-gray-100';
const filterInputClass = 'w-full border rounded-xl px-3 py-2 dark:bg-gray-900 dark:border-gray-700 dark:text-gray-100';
// The list endpoint pages its results (20 by default), so the page asks for a bigger page and
// offers "Load more" instead of silently showing only the first few members.
const PAGE_SIZE = 50;
const MAX_LIMIT = 200; // the API's own cap per request
const EXPIRY_LABEL = { 7: 'Expiring in 7 days', 15: 'Expiring in 15 days', 30: 'Expiring in 30 days', 60: 'Expiring in 60 days' };

// "in 5 days" / "today" / "12 days ago" — the filter is only useful if the list shows
// how close each membership actually is to lapsing.
const expiryLabel = (end) => {
  if (!end) return '—';
  const days = Math.ceil((new Date(end) - new Date()) / (24 * 60 * 60 * 1000));
  if (days === 0) return 'today';
  if (days < 0) return `${Math.abs(days)} day${days === -1 ? '' : 's'} ago`;
  return `in ${days} day${days === 1 ? '' : 's'}`;
};

export default function Members() {
  const { user } = useAuth();
  const isTenantAdmin = user.role === 'tenant-admin';
  const canBulkUpload = useFeature('features:bulkUpload');
  const canUseUpi = useFeature('features:upiPayments');
  const canAssignTrainer = useFeature('features:trainerAssignment');
  const canShowPersonalDetails = useFeature('fields:memberPersonalDetails');
  const canRemind = useFeature('features:whatsappReminders');
  const [sendingPlan, setSendingPlan] = useState(false);
  const canBulkWhatsApp = useFeature('features:whatsappBulk');
  const [searchParams] = useSearchParams();
  const [showRemind, setShowRemind] = useState(() => searchParams.get('remind') === '1' && canRemind);
  const urlBranchId = searchParams.get('branchId');
  const urlSearch = (searchParams.get('search') || '').slice(0, 60);
  const urlStatus = ['active', 'expired', 'frozen', 'cancelled'].includes(searchParams.get('status')) ? searchParams.get('status') : '';
  const urlExpiring = ['7', '15', '30', '60'].includes(searchParams.get('expiring')) ? searchParams.get('expiring') : '';
  const [members, setMembers] = useState([]);
  const [branches, setBranches] = useState([]);
  const [plans, setPlans] = useState([]);
  const [trainers, setTrainers] = useState([]);
  const [branchFilter, setBranchFilter] = useState(urlBranchId || '');
  const [statusFilter, setStatusFilter] = useState(urlStatus);
  const [planFilter, setPlanFilter] = useState('');
  const [expiringFilter, setExpiringFilter] = useState(urlExpiring);
  const [showInactive, setShowInactive] = useState(false);
  const [search, setSearch] = useState(urlSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(urlSearch);
  const [showFilters, setShowFilters] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [total, setTotal] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const menuRef = useRef(null);
  const loadedRef = useRef(0); // how many rows the list currently holds, so a refresh keeps them
  const requestRef = useRef(0); // only the newest response may update the list
  const [showAddModal, setShowAddModal] = useState(searchParams.get('add') === '1');
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkUsed, setBulkUsed] = useState(false); // once opened it stays mounted, as before
  if (showBulkModal && !bulkUsed) setBulkUsed(true);
  const [form, setForm] = useState(getEmptyForm);
  // Add Member modal steps: 'form' -> (UPI only) 'upi' QR/confirm -> 'receipt'.
  const [addStep, setAddStep] = useState('form');
  const [upiSettings, setUpiSettings] = useState({ name: '', upiId: '', upiPaymentLink: '' });
  const [createdMember, setCreatedMember] = useState(null);
  const [lastPayment, setLastPayment] = useState(null);
  const [markingPaid, setMarkingPaid] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [showOptional, setShowOptional] = useState(false);
  const [renewingMember, setRenewingMember] = useState(null);
  const [appAccess, setAppAccess] = useState(null); // { member, creds?, error? }
  const [plansMember, setPlansMember] = useState(null);
  const [memberFields, setMemberFields] = useState([]); // the gym's own extra fields
  const [phoneMatches, setPhoneMatches] = useState([]); // members who already use the phone typed in the add form
  const [editingPhone, setEditingPhone] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editingBranchId, setEditingBranchId] = useState('');
  const [editForm, setEditForm] = useState(emptyEditForm);
  const [editingName, setEditingName] = useState('');
  const [editError, setEditError] = useState('');
  const editRef = useRef(null);
  // The form sits above the table: without this, pressing Edit on a row further down changed something off screen and looked dead.
  useEffect(() => {
    if (!editingId) return;
    editRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    editRef.current?.querySelector('input')?.focus({ preventScroll: true });
  }, [editingId]);

  const selectedPlan = plans.find((p) => p._id === form.membershipPlanId);
  // The UPI account follows the branch the member joins: the owner may give each branch its own.
  const formUpi = accountForBranch(upiSettings, isTenantAdmin ? form.branchId : user.branchId);
  const stepUpi = accountForBranch(upiSettings, createdMember?.branchId);
  const computedEndDate = useMemo(() => {
    if (!selectedPlan || !form.membershipStart) return '';
    return addPlanMonths(form.membershipStart, selectedPlan.durationUnit);
  }, [selectedPlan, form.membershipStart]);
  const computedAmount = useMemo(() => {
    if (!selectedPlan) return 0;
    const discount = Number(form.discountPercent) || 0;
    return Math.round(selectedPlan.price * (1 - discount / 100));
  }, [selectedPlan, form.discountPercent]);
  // The amount charged is editable — staff can override the plan-price-minus-discount
  // figure (part payment, negotiated rate, rounding). Picking a different plan or
  // changing the discount recalculates it, deliberately discarding a manual override.
  useEffect(() => { setForm((f) => ({ ...f, amount: String(computedAmount) })); }, [computedAmount]);
  const finalAmount = Number(form.amount) || 0;

  useEffect(() => { if (urlBranchId) setBranchFilter(urlBranchId); }, [urlBranchId]);
  // A link or the top bar's search can send you here already filtered; follow it when it changes while you are on the page.
  useEffect(() => {
    setSearch(urlSearch); setDebouncedSearch(urlSearch); setStatusFilter(urlStatus); setExpiringFilter(urlExpiring);
  }, [urlSearch, urlStatus, urlExpiring]);

  // Warn (never block) when the phone typed into the add form already belongs to a member.
  useEffect(() => {
    const digits = form.phone.replace(/\D/g, '');
    if (!showAddModal || digits.length < 6) { setPhoneMatches([]); return undefined; }
    let cancelled = false;
    const t = setTimeout(() => {
      membersAPI.phoneCheck({ phone: form.phone })
        .then((res) => { if (!cancelled) setPhoneMatches(res.data.matches); })
        .catch(() => { if (!cancelled) setPhoneMatches([]); });
    }, 400);
    return () => { cancelled = true; clearTimeout(t); };
  }, [form.phone, showAddModal]);

  const filterParams = () => {
    const params = {};
    if (isTenantAdmin && branchFilter) params.branchId = branchFilter;
    if (statusFilter) params.membershipStatus = statusFilter;
    if (planFilter) params.membershipPlanId = planFilter;
    if (expiringFilter) params.expiringInDays = expiringFilter;
    if (showInactive) params.includeInactive = 'true';
    if (debouncedSearch) params.search = debouncedSearch;
    return params;
  };
  // Reloads from the top but asks for as many rows as are already showing (up to the API cap),
  // so editing or renewing a member does not throw away the pages staff had scrolled through.
  const load = () => {
    const ticket = ++requestRef.current;
    const limit = Math.min(MAX_LIMIT, Math.max(PAGE_SIZE, loadedRef.current));
    return membersAPI.list({ ...filterParams(), page: 1, limit }).then((res) => {
      if (ticket !== requestRef.current) return;
      loadedRef.current = res.data.members.length;
      setMembers(res.data.members);
      setTotal(res.data.total);
    });
  };
  const loadMore = async () => {
    if (loadingMore) return;
    setLoadingMore(true);
    const ticket = requestRef.current;
    try {
      const page = Math.floor(members.length / PAGE_SIZE) + 1;
      const res = await membersAPI.list({ ...filterParams(), page, limit: PAGE_SIZE });
      if (ticket !== requestRef.current) return;
      setMembers((prev) => {
        const seen = new Set(prev.map((m) => m._id));
        const next = [...prev, ...res.data.members.filter((m) => !seen.has(m._id))];
        loadedRef.current = next.length;
        return next;
      });
      setTotal(res.data.total);
    } finally {
      setLoadingMore(false);
    }
  };
  useEffect(() => {
    if (isTenantAdmin) branchesAPI.list().then((res) => setBranches(res.data));
    membershipPlansAPI.list().then((res) => setPlans(res.data));
    // Tenant-wide for tenant-admin, own-branch-only for branch-manager — already scoped
    // correctly server-side (backend/controllers/staffController.js list).
    staffAPI.list({ role: 'trainer' }).then((res) => setTrainers(res.data));
    tenantSettingsAPI.get().then((res) => setUpiSettings(res.data));
    tenantSettingsAPI.getMemberFields().then((res) => setMemberFields(res.data.fields)).catch(() => {});
  }, []);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);
  // A changed filter starts a fresh list; only a refresh after an edit keeps the loaded rows.
  useEffect(() => { loadedRef.current = 0; load(); }, [branchFilter, statusFilter, planFilter, expiringFilter, showInactive, debouncedSearch]);
  useEffect(() => {
    if (!menuOpen) return undefined;
    const close = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', onKey); };
  }, [menuOpen]);

  const branchName = (id) => branches.find((b) => b._id === id)?.name || id;
  const planName = (id) => plans.find((p) => p._id === id)?.name;
  // Only tenant-admin needs filtering by branch (their trainers list spans the whole
  // tenant); a branch-manager's fetched trainers are already all one branch.
  const trainersForBranch = (branchId) => (isTenantAdmin ? trainers.filter((t) => t.branchId === branchId) : trainers);

  const clearFilters = () => { setBranchFilter(''); setStatusFilter(''); setPlanFilter(''); setExpiringFilter(''); setShowInactive(false); };

  const openAddModal = () => {
    setForm({ ...getEmptyForm(), branchId: branchFilter || '' });
    setAddStep('form');
    setCreatedMember(null);
    setLastPayment(null);
    setFormError('');
    setShowOptional(false);
    setShowAddModal(true);
  };
  const closeAddModal = () => {
    load();
    setShowAddModal(false);
    setAddStep('form');
    setCreatedMember(null);
    setLastPayment(null);
    setFormError('');
  };

  const buildMemberPayload = () => {
    const { emergencyContactName, emergencyContactPhone, customFields, ...rest } = form;
    const extra = payloadFromForm(memberFields, customFields);
    return {
      ...rest,
      ...(Object.keys(extra).length ? { customFields: extra } : {}),
      membershipPlanId: form.membershipPlanId || undefined,
      assignedTrainerId: form.assignedTrainerId || null,
      emergencyContact: emergencyContactName || emergencyContactPhone
        ? { name: emergencyContactName, phone: emergencyContactPhone }
        : undefined,
    };
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (saving) return; // a double-click would otherwise create the member twice
    if (phoneMatches.length > 0 && !window.confirm(`${duplicatePhoneMessage(phoneMatches)}\n\nAdd this member anyway?`)) return;
    setSaving(true);
    setFormError('');
    try {
      if (form.membershipPlanId && form.paymentMethod === 'upi') {
        // Nothing is saved yet: closing the QR step with X must not leave a member behind.
        // The member is created when staff confirms the payment or chooses "Pay later".
        setAddStep('upi');
        return;
      }
      const { data: member } = await membersAPI.create(buildMemberPayload());
      // The member exists from here on, whichever step comes next or however the modal is
      // dismissed, so show them in the list now rather than only on "Done".
      load();

      if (form.membershipPlanId) {
        const { data: payment } = await paymentsAPI.create({
          memberId: member._id,
          membershipPlanId: form.membershipPlanId,
          amount: finalAmount,
          method: 'cash',
          status: 'paid',
        });
        setCreatedMember(member);
        setLastPayment(payment);
        setAddStep('receipt');
        return;
      }
      if (member.appAccess) { setCreatedMember(member); setAddStep('welcome'); return; }
      setShowAddModal(false);
      load();
    } catch (err) {
      // Previously this rejection was swallowed: a duplicate email or a validation
      // failure left the modal sitting there with no explanation.
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  // Creates the member at the moment payment is settled or deferred; if the payment call then
  // fails, a retry reuses the member already created instead of adding a second one.
  const ensureMember = async () => {
    if (createdMember) return createdMember;
    const { data: member } = await membersAPI.create(buildMemberPayload());
    setCreatedMember(member);
    load();
    return member;
  };

  const handleMarkUpiPaid = async () => {
    if (markingPaid) return;
    setMarkingPaid(true);
    setFormError('');
    try {
      const member = await ensureMember();
      const { data: payment } = await paymentsAPI.create({
        memberId: member._id,
        membershipPlanId: form.membershipPlanId,
        amount: finalAmount,
        method: 'upi',
        status: 'paid',
      });
      setLastPayment(payment);
      setAddStep('receipt');
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setMarkingPaid(false);
    }
  };

  // Walking away from the QR used to leave nothing behind — the member existed, the
  // money didn't, and nobody knew to chase it. A pending payment makes the debt visible
  // on the Payments page, where it can be settled with Mark Paid.
  const handleUpiPayLater = async () => {
    if (markingPaid) return;
    setMarkingPaid(true);
    setFormError('');
    try {
      const member = await ensureMember();
      await paymentsAPI.create({
        memberId: member._id,
        membershipPlanId: form.membershipPlanId,
        amount: finalAmount,
        method: 'upi',
        status: 'pending',
      });
      if (member.appAccess) { setAddStep('welcome'); load(); return; }
      closeAddModal();
      load();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setMarkingPaid(false);
    }
  };

  const handleDoneAfterPayment = () => {
    if (createdMember?.appAccess) { setAddStep('welcome'); setLastPayment(null); load(); return; }
    setShowAddModal(false);
    setAddStep('form');
    setCreatedMember(null);
    setLastPayment(null);
    load();
  };

  const startEdit = (member) => {
    setEditingId(member._id);
    setEditingName(member.name);
    setEditError('');
    setEditingPhone(member.phone);
    setEditingBranchId(member.branchId);
    setEditForm({
      name: member.name,
      phone: member.phone,
      email: member.email || '',
      dob: member.dob ? member.dob.slice(0, 10) : '',
      gender: member.gender || '',
      membershipStatus: member.membershipStatus,
      isActive: member.isActive,
      whatsappOptOut: !!member.whatsappOptOut,
      whatsappMarketingOptIn: !!member.whatsappMarketingOptIn,
      assignedTrainerId: member.assignedTrainerId || '',
      customFields: Object.fromEntries(memberFields.map((f) => [f.key, toInputValue(f, member.customFields?.[f.key])])),
    });
  };

  const cancelEdit = () => { setEditingId(null); setEditingBranchId(''); setEditForm(emptyEditForm); };

  const handleUpdate = async (e) => {
    e.preventDefault();
    if (editForm.phone.trim() !== editingPhone.trim()) {
      const { data } = await membersAPI.phoneCheck({ phone: editForm.phone, excludeId: editingId }).catch(() => ({ data: { matches: [] } }));
      if (data.matches.length > 0 && !window.confirm(`${duplicatePhoneMessage(data.matches)}\n\nSave this number anyway?`)) return;
    }
    setEditError('');
    try {
      await membersAPI.update(editingId, {
        ...editForm,
        customFields: payloadFromForm(memberFields, editForm.customFields, { clearBlank: true }),
        email: editForm.email || undefined,
        gender: editForm.gender || undefined,
        assignedTrainerId: editForm.assignedTrainerId || null,
      });
    } catch (err) {
      setEditError(err?.response?.data?.message || 'Could not save the changes. Please try again.');
      return;
    }
    cancelEdit();
    load();
  };

  const handleDeactivate = async (member) => {
    if (!window.confirm(`Deactivate "${member.name}"? They'll no longer be able to check in or log in.`)) return;
    await membersAPI.remove(member._id);
    load();
  };

  const chips = [
    isTenantAdmin && branchFilter && { key: 'branch', text: branchName(branchFilter), clear: () => setBranchFilter('') },
    statusFilter && { key: 'status', text: statusFilter[0].toUpperCase() + statusFilter.slice(1), clear: () => setStatusFilter('') },
    planFilter && { key: 'plan', text: planName(planFilter) || 'Plan', clear: () => setPlanFilter('') },
    expiringFilter && { key: 'expiry', text: EXPIRY_LABEL[expiringFilter] || `Expiring in ${expiringFilter} days`, clear: () => setExpiringFilter('') },
    showInactive && { key: 'inactive', text: 'Incl. deactivated', clear: () => setShowInactive(false) },
  ].filter(Boolean);
  const hasFilters = chips.length > 0;
  const clearAll = () => { clearFilters(); setSearch(''); };
  const toolBtn = 'border rounded-xl px-3 py-2 text-sm dark:border-gray-700 dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-gray-800';

  return (
    <div className="p-4 sm:p-6 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl sm:text-2xl font-semibold text-gray-900 dark:text-gray-100 min-w-0 truncate">
          Members{total !== null && <span className="text-gray-500 dark:text-gray-400 font-normal"> ({total})</span>}
        </h1>
        <div className="flex items-center gap-2 shrink-0">
          {canRemind && (
            <button onClick={() => setShowRemind(true)} className={`${toolBtn} hidden sm:block`}>WhatsApp reminders</button>
          )}
          {canBulkUpload && (
            <button onClick={() => setShowBulkModal(true)} className={`${toolBtn} hidden sm:block`}>Bulk Upload</button>
          )}
          <button onClick={() => setSendingPlan(true)} className={`${toolBtn} hidden sm:block`}>Send a plan</button>
          <button onClick={openAddModal} className="bg-accent-strong text-white rounded-xl px-4 py-2 text-sm sm:text-base dark:bg-accent dark:text-accent-ink dark:font-semibold dark:hover:bg-accent-hover">
            <span className="sm:hidden">+ Add</span><span className="hidden sm:inline">+ Add Member</span>
          </button>
          <div ref={menuRef} className="relative sm:hidden">
            <button type="button" aria-label="More actions" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)} className={`${toolBtn} px-2.5`}>
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
            </button>
            {menuOpen && (
              <div role="menu" className="absolute right-0 mt-1 z-20 min-w-40 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-lg py-1">
                {canRemind && <button role="menuitem" onClick={() => { setMenuOpen(false); setShowRemind(true); }} className="block w-full text-left px-4 py-2 text-sm text-gray-800 dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-gray-700">WhatsApp reminders</button>}
                <button role="menuitem" onClick={() => { setMenuOpen(false); setSendingPlan(true); }} className="block w-full text-left px-4 py-2 text-sm text-gray-800 dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-gray-700">Send a plan</button>
                {canBulkUpload && <button role="menuitem" onClick={() => { setMenuOpen(false); setShowBulkModal(true); }} className="block w-full text-left px-4 py-2 text-sm text-gray-800 dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-gray-700">Bulk Upload</button>}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="flex gap-2">
        <input
          type="search"
          aria-label="Search members by name"
          placeholder="Search by name"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={`${filterInputClass} flex-1 min-w-0`}
        />
        <button type="button" aria-expanded={showFilters} onClick={() => setShowFilters((o) => !o)} className={`${toolBtn} flex items-center gap-2 shrink-0 ${showFilters ? 'border-accent' : ''}`}>
          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M3 5h18M6 12h12M10 19h4" /></svg>
          Filters
          {hasFilters && <span className="rounded-full bg-accent-strong dark:bg-accent text-white dark:text-accent-ink text-xs font-semibold px-1.5 min-w-5 text-center">{chips.length}</span>}
        </button>
      </div>

      {showFilters && (
        <div className="bg-white dark:bg-gray-800 dark:border dark:border-gray-700 p-4 rounded-2xl shadow space-y-3">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {isTenantAdmin && (
              <div>
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Branch</label>
                <select value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)} className={filterInputClass}>
                  <option value="">All branches</option>
                  {branches.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Status</label>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={filterInputClass}>
                <option value="">All statuses</option>
                <option value="active">Active</option>
                <option value="expired">Expired</option>
                <option value="frozen">Frozen</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Plan</label>
              <select value={planFilter} onChange={(e) => setPlanFilter(e.target.value)} className={filterInputClass}>
                <option value="">All plans</option>
                {plans.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Expiry</label>
              <select value={expiringFilter} onChange={(e) => setExpiringFilter(e.target.value)} className={filterInputClass}>
                <option value="">Any expiry</option>
                {Object.entries(EXPIRY_LABEL).map(([days, label]) => <option key={days} value={days}>{label}</option>)}
              </select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
            Show deactivated
          </label>
        </div>
      )}

      {(hasFilters || search) && (
        <div className="flex flex-wrap items-center gap-2">
          {chips.map((c) => (
            <button key={c.key} type="button" onClick={c.clear} aria-label={`Remove filter: ${c.text}`} className="flex items-center gap-1.5 rounded-full border border-gray-300 dark:border-gray-600 px-3 py-1 text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800">
              {c.text}<span aria-hidden="true" className="text-gray-400">×</span>
            </button>
          ))}
          <button type="button" onClick={clearAll} className="text-xs font-medium text-accent-strong hover:underline dark:font-normal dark:text-blue-400">Clear all</button>
        </div>
      )}

      <Modal open={showAddModal} onClose={() => { if (addStep !== 'welcome' || window.confirm('Close without sharing?\nThe password is shown only once. If you close this, you will have to reset it again to get a new one.')) closeAddModal(); }} title={addStep === 'welcome' ? 'Member added' : 'Add Member'}>
        {formError && (
          <div className="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
            {formError}
          </div>
        )}

        {addStep === 'form' && (
        <form onSubmit={handleCreate} className="flex flex-col gap-3">
          {isTenantAdmin && (
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Branch</label>
              <select value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })} required className={`${inputClass} w-full`}>
                <option value="" disabled>Select branch</option>
                {branches.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Name</label>
            <input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required className={`${inputClass} w-full`} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Phone</label>
              <input
                {...phoneProps}
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                required
                className={`${inputClass} w-full`}
              />
              {phoneMatches.length > 0 && (
                <p role="status" className="text-xs text-amber-700 dark:text-amber-400 mt-1">
                  {duplicatePhoneMessage(phoneMatches)} You can still add this member.
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Email (optional)</label>
              <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={`${inputClass} w-full`} />
            </div>
          </div>
          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Membership Plan</label>
            <select
              value={form.membershipPlanId}
              onChange={(e) => setForm({ ...form, membershipPlanId: e.target.value, discountPercent: '' })}
              className={`${inputClass} w-full`}
            >
              <option value="">No plan yet</option>
              {plans.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
            </select>
          </div>
          {canAssignTrainer && (
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Trainer (optional)</label>
              <select
                value={form.assignedTrainerId}
                onChange={(e) => setForm({ ...form, assignedTrainerId: e.target.value })}
                disabled={isTenantAdmin && !form.branchId}
                className={`${inputClass} w-full disabled:opacity-60`}
              >
                <option value="">No trainer assigned</option>
                {trainersForBranch(form.branchId).map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}
              </select>
              {/* The list is branch-specific, so it's empty until a branch is chosen —
                  say so rather than showing a mysteriously empty dropdown. */}
              {isTenantAdmin && !form.branchId && (
                <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">Pick a branch first to see its trainers.</p>
              )}
              {isTenantAdmin && form.branchId && trainersForBranch(form.branchId).length === 0 && (
                <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">This branch has no trainers yet.</p>
              )}
            </div>
          )}
          {/* Collapsed by default so the common path stays short. These map to real
              Member fields (dob/gender/emergencyContact) that the API already stored but
              the form never collected. */}
          {canShowPersonalDetails && (
          <div className="border-t border-gray-200 dark:border-gray-700 pt-2">
            <button
              type="button"
              onClick={() => setShowOptional((v) => !v)}
              className="text-sm font-medium text-accent-strong hover:underline dark:font-normal dark:text-blue-400"
            >
              {showOptional ? '− Hide' : '+ Add'} personal & emergency details
            </button>
          </div>
          )}
          {canShowPersonalDetails && showOptional && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Date of Birth</label>
                <input type="date" max={todayStr()} value={form.dob} onChange={(e) => setForm({ ...form, dob: e.target.value })} className={`${inputClass} w-full`} />
              </div>
              <div>
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Gender</label>
                <select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })} className={`${inputClass} w-full`}>
                  <option value="">—</option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other</option>
                  <option value="prefer_not_say">Prefer not to say</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Emergency Contact</label>
                <input
                  placeholder="Name"
                  value={form.emergencyContactName}
                  onChange={(e) => setForm({ ...form, emergencyContactName: e.target.value })}
                  className={`${inputClass} w-full`}
                />
              </div>
              <div>
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Emergency Phone</label>
                <input
                  {...phoneProps}
                  placeholder="Phone"
                  value={form.emergencyContactPhone}
                  onChange={(e) => setForm({ ...form, emergencyContactPhone: e.target.value })}
                  className={`${inputClass} w-full`}
                />
              </div>
            </div>
          )}
          {memberFields.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-medium text-gray-500 dark:text-gray-400">Additional details</div>
              <CustomFieldInputs fields={memberFields} values={form.customFields} onChange={(customFields) => setForm({ ...form, customFields })} />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Start Date</label>
              <input type="date" value={form.membershipStart} onChange={(e) => setForm({ ...form, membershipStart: e.target.value })} className={`${inputClass} w-full`} />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">End Date</label>
              <input type="date" value={computedEndDate} disabled className={`${inputClass} w-full opacity-70 cursor-not-allowed`} title="Calculated from the plan's duration, based on real calendar dates" />
            </div>
          </div>
          {form.membershipPlanId && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Discount %</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  placeholder="0"
                  value={form.discountPercent}
                  onChange={(e) => setForm({ ...form, discountPercent: e.target.value })}
                  className={`${inputClass} w-full`}
                />
              </div>
              <div>
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Final Amount</label>
                <input
                  type="number"
                  min="0"
                  required
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  className={`${inputClass} w-full`}
                />
              </div>
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-1 col-span-2">
                Plan price ₹{selectedPlan?.price}{Number(form.discountPercent) > 0 ? ` minus ${form.discountPercent}% discount` : ''} = ₹{computedAmount}.
                {finalAmount !== computedAmount && ` Overridden to ₹${finalAmount}.`} Edit the amount to charge something else — this is what gets recorded and shown on the receipt.
              </p>
            </div>
          )}
          {form.membershipPlanId && (
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Payment Method</label>
              <div className="flex gap-4">
                <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
                  <input
                    type="radio"
                    name="paymentMethod"
                    checked={form.paymentMethod === 'cash'}
                    onChange={() => setForm({ ...form, paymentMethod: 'cash' })}
                  />
                  Cash
                </label>
                <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
                  <input
                    type="radio"
                    name="paymentMethod"
                    checked={form.paymentMethod === 'upi'}
                    disabled={!formUpi.upiId || !canUseUpi}
                    onChange={() => setForm({ ...form, paymentMethod: 'upi' })}
                  />
                  UPI {!canUseUpi ? '(not available on your plan)' : !formUpi.upiId && '(configure in Payment Settings first)'}
                </label>
              </div>
            </div>
          )}
          <div className="flex gap-2 pt-2">
            <button type="submit" disabled={saving} className="bg-accent-strong text-white rounded px-4 py-2 dark:bg-accent dark:text-accent-ink dark:font-semibold dark:hover:bg-accent-hover disabled:opacity-50">
              {saving ? 'Saving...' : form.membershipPlanId && form.paymentMethod === 'upi' ? 'Pay Now' : 'Save Member'}
            </button>
            <button type="button" onClick={closeAddModal} className="border rounded px-4 py-2 dark:border-gray-600 dark:text-gray-100">Cancel</button>
          </div>
        </form>
        )}

        {addStep === 'upi' && (
          <div className="flex flex-col items-center gap-4 text-center py-2">
            <p className="text-sm text-gray-600 dark:text-gray-300">
              Have {form.name} scan and pay <span className="font-semibold">₹{finalAmount}</span>, then confirm below.
            </p>
            <div className="bg-white p-3 rounded border dark:border-gray-600">
              <QRCodeSVG
                value={buildUpiLink({
                  upiId: stepUpi.upiId,
                  payeeName: upiSettings.name,
                  amount: finalAmount,
                  note: `${form.name} -${selectedPlan?.name || 'Membership'}`,
                })}
                size={180}
              />
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400">UPI ID: <span className="font-mono">{stepUpi.upiId}</span></p>
            {stepUpi.upiPaymentLink && (
              <a href={stepUpi.upiPaymentLink} target="_blank" rel="noreferrer" className="text-sm font-medium text-accent-strong hover:underline dark:font-normal dark:text-blue-400">
                Or open payment link
              </a>
            )}
            <div className="flex gap-2 pt-2">
              <button
                onClick={handleMarkUpiPaid}
                disabled={markingPaid}
                className="bg-accent-strong text-white rounded px-4 py-2 dark:bg-accent dark:text-accent-ink dark:font-semibold dark:hover:bg-accent-hover disabled:opacity-50"
              >
                {markingPaid ? 'Confirming...' : 'Mark as Paid'}
              </button>
              <button type="button" onClick={handleUpiPayLater} disabled={markingPaid} className="border rounded px-4 py-2 dark:border-gray-600 dark:text-gray-100 disabled:opacity-50">
                Pay later
              </button>
            </div>
          </div>
        )}

        {addStep === 'welcome' && createdMember?.appAccess && (
          <WelcomeCard
            gymName={upiSettings.name}
            member={createdMember}
            access={createdMember.appAccess}
            planName={selectedPlan?.name}
            validUntil={createdMember.membershipEnd ? fmtDate(createdMember.membershipEnd) : ''}
            onDone={closeAddModal}
          />
        )}

        {addStep === 'receipt' && createdMember && lastPayment && (
          <div className="flex flex-col items-center gap-3 text-center py-2">
            <div className="text-green-600 dark:text-green-400 text-3xl">✓</div>
            <p className="text-gray-900 dark:text-gray-100 font-medium">Payment recorded</p>
            <PaymentReceipt
              tenantName={upiSettings.name}
              member={createdMember}
              planName={selectedPlan?.name}
              planDuration={selectedPlan?.durationUnit}
              period={{ start: createdMember.membershipStart, end: createdMember.membershipEnd }}
              discountPercent={form.discountPercent}
              branchName={branches.find((b) => b._id === createdMember.branchId)?.name}
              amount={lastPayment.amount}
              method={lastPayment.method}
              invoiceNumber={lastPayment.invoiceNumber}
              paidAt={lastPayment.paidAt}
            />
            <button onClick={handleDoneAfterPayment} className="bg-accent-strong text-white rounded px-4 py-2 dark:bg-accent dark:text-accent-ink dark:font-semibold dark:hover:bg-accent-hover mt-2">
              Done
            </button>
          </div>
        )}
      </Modal>

      <Modal open={!!appAccess} onClose={() => { if (!appAccess?.creds || window.confirm('Close without copying?\nThe password is shown only once. If you close this, you will have to reset it again to get a new one.')) setAppAccess(null); }} title={`App login and password reset: ${appAccess?.member?.name || ''}`}>
        {appAccess && !appAccess.creds && (
          <div className="space-y-3 text-sm text-gray-700 dark:text-gray-200">
            <p>This creates a temporary password for the member app, for a first login or a forgotten password. Their current password stops working and they are signed out of the app.</p>
            {appAccess.error && <p className="text-red-600 dark:text-red-400">{appAccess.error}</p>}
            <button
              onClick={async () => {
                try {
                  const res = await membersAPI.issueAppAccess(appAccess.member._id);
                  setAppAccess({ member: appAccess.member, creds: res.data });
                } catch (err) {
                  setAppAccess({ member: appAccess.member, error: err.response?.data?.message || 'Could not create a login.' });
                }
              }}
              className="bg-accent-strong text-white rounded px-4 py-2 dark:bg-accent dark:text-accent-ink dark:font-semibold"
            >
              Create temporary password
            </button>
          </div>
        )}
        {appAccess?.creds && (
          <div className="space-y-3 text-sm text-gray-700 dark:text-gray-200">
            <p>Send this card to the member. The password is shown once; they can change it after signing in.</p>
            <WelcomeCard gymName={upiSettings.name} member={appAccess.member} access={appAccess.creds} onDone={() => setAppAccess(null)} />
          </div>
        )}
      </Modal>

      <MemberPlansModal open={!!plansMember} member={plansMember} onClose={() => setPlansMember(null)} />
      <SendPlanModal open={sendingPlan} onClose={() => setSendingPlan(false)} />

      <RenewMembershipModal
        open={!!renewingMember}
        member={renewingMember}
        onClose={() => setRenewingMember(null)}
        onRenewed={load}
      />

      {bulkUsed && (
        <LoadBoundary resetKey={showBulkModal}>
          <Suspense fallback={null}>
            <BulkUploadMembersModal
              open={showBulkModal}
              onClose={() => setShowBulkModal(false)}
              branches={branches}
              plans={plans}
              onImported={load}
              memberFields={memberFields}
              onFieldsChanged={setMemberFields}
              onPlanCreated={(plan) => setPlans((prev) => [...prev, plan])}
              canCreate={isTenantAdmin}
              fixedBranchId={isTenantAdmin ? undefined : user.branchId}
            />
          </Suspense>
        </LoadBoundary>
      )}

      {editingId && (
        <form ref={editRef} onSubmit={handleUpdate} className="bg-white dark:bg-gray-800 dark:border dark:border-gray-700 p-4 rounded-2xl shadow space-y-3 border-2 border-gray-900 dark:border-gray-100">
          <div className="text-sm text-gray-500 dark:text-gray-400">Editing member: <strong className="text-gray-900 dark:text-gray-100">{editingName}</strong></div>
          <div className="flex flex-wrap gap-3 items-end">
            <input placeholder="Name" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} required className={inputClass} />
            <input {...phoneProps} placeholder="Phone" value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} required className={inputClass} />
            <input placeholder="Email" type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} className={inputClass} />
            <input placeholder="DOB" type="date" value={editForm.dob} onChange={(e) => setEditForm({ ...editForm, dob: e.target.value })} className={inputClass} />
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Gender</label>
              <select value={editForm.gender} onChange={(e) => setEditForm({ ...editForm, gender: e.target.value })} className={inputClass}>
                <option value="">—</option>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
                <option value="prefer_not_say">Prefer not to say</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Status</label>
              <select value={editForm.membershipStatus} onChange={(e) => setEditForm({ ...editForm, membershipStatus: e.target.value })} className={inputClass}>
                <option value="active">Active</option>
                <option value="expired">Expired</option>
                <option value="frozen">Frozen</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
            {canAssignTrainer && (
              <div>
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Trainer (optional)</label>
                <select value={editForm.assignedTrainerId} onChange={(e) => setEditForm({ ...editForm, assignedTrainerId: e.target.value })} className={inputClass}>
                  <option value="">No trainer assigned</option>
                  {trainersForBranch(editingBranchId).map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}
                </select>
              </div>
            )}
            <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
              <input type="checkbox" checked={editForm.isActive} onChange={(e) => setEditForm({ ...editForm, isActive: e.target.checked })} />
              Active
            </label>
            {(canRemind || canBulkWhatsApp) && (
              <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                <input type="checkbox" checked={!!editForm.whatsappOptOut} onChange={(e) => setEditForm({ ...editForm, whatsappOptOut: e.target.checked })} />
                Do not message on WhatsApp
              </label>
            )}
            {canBulkWhatsApp && (
              <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                <input type="checkbox" checked={!!editForm.whatsappMarketingOptIn} onChange={(e) => setEditForm({ ...editForm, whatsappMarketingOptIn: e.target.checked })} />
                Agreed to offers and wishes on WhatsApp
              </label>
            )}
          </div>
          <CustomFieldInputs fields={memberFields} values={editForm.customFields} onChange={(customFields) => setEditForm({ ...editForm, customFields })} className="grid grid-cols-2 sm:grid-cols-3 gap-3" />
          {editError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{editError}</p>}
          <div className="flex gap-2">
            <button type="submit" className="bg-accent-strong text-white rounded px-4 py-2 dark:bg-accent dark:text-accent-ink dark:font-semibold dark:hover:bg-accent-hover">Save Changes</button>
            <button type="button" onClick={cancelEdit} className="border rounded px-4 py-2 dark:border-gray-600 dark:text-gray-100">Cancel</button>
          </div>
        </form>
      )}

      {total === null ? (
        <p className="text-center text-sm text-gray-500 dark:text-gray-400 py-8">Loading members...</p>
      ) : (
      <DataTable tableId="members"
        columns={[
          { key: 'photo', label: 'Photo', render: (r) => <MemberPhoto member={r} /> },
          { key: 'name', label: 'Name' },
          { key: 'phone', label: 'Phone' },
          ...(isTenantAdmin ? [{ key: 'branch', label: 'Branch', render: (r) => branchName(r.branchId), hideOnMobile: true }] : []),
          { key: 'plan', label: 'Plan', render: (r) => (r.membershipPlanId ? planName(r.membershipPlanId) || '—' : '—') },
          {
            key: 'planEndDate',
            label: 'Plan End Date',
            render: (r) => (r.membershipEnd ? new Date(r.membershipEnd).toLocaleDateString() : '—'),
          },
          {
            key: 'expires',
            label: 'Expires',
            render: (r) => (
              <span className={r.membershipEnd && new Date(r.membershipEnd) < new Date() ? 'text-red-600 dark:text-red-400' : ''}>
                {expiryLabel(r.membershipEnd)}
              </span>
            ),
          },
          // The gym's own fields: off by default so the table stays readable; switch them on in Columns.
          ...memberFields.map((f) => ({ key: `cf:${f.key}`, label: f.label, defaultHidden: true, render: (r) => formatFieldValue(f, r.customFields?.[f.key]) })),
          {
            key: 'actions',
            label: 'Actions',
            render: (row) => (
              <div className="flex gap-2">
                <button onClick={() => setRenewingMember(row)} className="font-medium text-accent-strong hover:underline dark:font-normal dark:text-green-400">
                  {row.membershipPlanId ? 'Renew' : 'Add Plan'}
                </button>
                {canRemind && needsReminder(row) && whatsappLink(row.phone, 'x') && (
                  <a
                    href={whatsappLink(row.phone, renewalMessage({ name: row.name, gym: upiSettings.name, planName: row.membershipPlanId ? planName(row.membershipPlanId) : '', endsOn: row.membershipEnd }))}
                    target="_blank" rel="noopener noreferrer"
                    aria-label={`Remind ${row.name} on WhatsApp`}
                    className="font-medium text-accent-strong hover:underline dark:font-normal dark:text-green-400"
                  >
                    Remind on WhatsApp
                  </a>
                )}
                <button onClick={() => startEdit(row)} className="font-medium text-accent-strong hover:underline dark:font-normal dark:text-blue-400">Edit</button>
                <button onClick={() => setPlansMember(row)} disabled={!row.isActive} className="font-medium text-accent-strong hover:underline dark:font-normal dark:text-purple-400 disabled:opacity-40 disabled:no-underline">Plans</button>
                <button onClick={() => setAppAccess({ member: row })} disabled={!row.isActive} className="font-medium text-accent-strong hover:underline dark:font-normal dark:text-gray-300 disabled:opacity-40 disabled:no-underline">App login / reset</button>
                <button
                  onClick={() => handleDeactivate(row)}
                  disabled={!row.isActive}
                  className="text-red-600 dark:text-red-400 hover:underline disabled:text-gray-300 dark:disabled:text-gray-600 disabled:no-underline disabled:cursor-not-allowed"
                >
                  {row.isActive ? 'Deactivate' : 'Inactive'}
                </button>
              </div>
            ),
          },
        ]}
        rows={members}
      />
      )}

      <WhatsAppRemindModal
        open={showRemind}
        onClose={() => setShowRemind(false)}
        gymName={upiSettings.name}
        planName={planName}
        branchId={isTenantAdmin ? (branchFilter || undefined) : undefined}
        bulkReady={canBulkWhatsApp}
      />

      {total !== null && total > 0 && (
        <div className="flex flex-col items-center gap-2 pb-2 text-sm text-gray-500 dark:text-gray-400">
          <span>Showing {members.length} of {total}</span>
          {members.length < total && (
            <button type="button" onClick={loadMore} disabled={loadingMore} className={`${toolBtn} disabled:opacity-50`}>
              {loadingMore ? 'Loading...' : `Load ${Math.min(PAGE_SIZE, total - members.length)} more`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
