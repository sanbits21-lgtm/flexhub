// Renewing from the member app. The member pays the gym's UPI ID with their own payment app and gives the transaction number; staff
// check the money arrived and confirm, and only then does the membership move. No payment passes through this server.
const mongoose = require('mongoose');
const Member = require('../models/Member');
const MembershipPlan = require('../models/MembershipPlan');
const MemberPayment = require('../models/MemberPayment');
const RenewalRequest = require('../models/RenewalRequest');
const Tenant = require('../models/Tenant');
const { accountFor } = require('../utils/paymentAccounts');
const { planAllowedAt } = require('../utils/planBranches');
const { applyRenewal, nextPeriod } = require('../utils/renewal');
const { withDerivedStatus } = require('../utils/membershipStatus');
const { logAudit } = require('../utils/audit');
const q = require('../utils/query');

const RECENT_DAYS = 30;

const memberView = (r) => r && ({
  _id: r._id, planName: r.planName, amount: r.amount, utr: r.utr, status: r.status, reason: r.reason || '', createdAt: r.createdAt, decidedAt: r.decidedAt,
});

// ---------- the member ----------

const upiLink = ({ upiId, payee, amount, note }) => `upi://pay?${new URLSearchParams({ pa: upiId, pn: payee, am: Number(amount).toFixed(2), cu: 'INR', tn: note }).toString().replace(/\+/g, '%20')}`;

const plansFor = async (member) => (await MembershipPlan.find({ tenantId: member.tenantId, isActive: true }).sort({ price: 1, name: 1 }).lean())
  .filter((p) => p.price > 0 && planAllowedAt(p, member.branchId));

exports.options = async (req, res) => {
  const member = await Member.findById(req.member._id).select('tenantId branchId memberCode membershipPlanId membershipEnd membershipStatus').lean();
  const [plans, account, tenant, latest] = await Promise.all([
    plansFor(member),
    accountFor(member.tenantId, member.branchId),
    Tenant.findById(member.tenantId).select('name').lean(),
    RenewalRequest.findOne({ memberId: member._id, status: { $ne: 'cancelled' }, createdAt: { $gte: new Date(Date.now() - RECENT_DAYS * 86400000) } }).sort({ createdAt: -1 }).lean(),
  ]);
  const now = new Date();
  res.json({
    membership: { end: member.membershipEnd || null, status: withDerivedStatus(member, now).membershipStatus, planId: member.membershipPlanId || null },
    // Without a UPI ID there is nowhere to pay: the screen says to renew at the desk.
    account: account.upiId ? { upiId: account.upiId, payeeName: tenant.name } : null,
    plans: plans.map((p) => ({
      _id: p._id, name: p.name, price: p.price, durationUnit: p.durationUnit, durationCount: p.durationCount, durationPeriod: p.durationPeriod,
      current: String(p._id) === String(member.membershipPlanId || ''),
      newEnd: nextPeriod(member, p, now, { keepRemaining: true }).end,
      upiLink: account.upiId ? upiLink({ upiId: account.upiId, payee: tenant.name, amount: p.price, note: `Renewal ${member.memberCode}` }) : null,
    })),
    request: memberView(latest),
  });
};

exports.submit = async (req, res) => {
  const { membershipPlanId, utr } = req.body;
  const member = await Member.findById(req.member._id).select('tenantId branchId membershipStatus').lean();
  if (member.membershipStatus === 'cancelled') return res.status(409).json({ message: 'Your membership was cancelled. Please speak to the front desk.' });
  const plan = (await plansFor(member)).find((p) => String(p._id) === String(membershipPlanId));
  if (!plan) return res.status(400).json({ message: 'That plan is not available at your branch.' });
  const account = await accountFor(member.tenantId, member.branchId);
  if (!account.upiId) return res.status(409).json({ message: 'Your gym is not taking UPI payments in the app. Please pay at the front desk.' });

  const used = { message: 'That transaction number has already been used. Check it, or speak to the front desk.' };
  if (await MemberPayment.exists({ tenantId: member.tenantId, gatewayRef: utr, status: { $ne: 'failed' } })) return res.status(409).json(used);
  await RenewalRequest.init(); // the one-use and one-at-a-time rules are indexes: make sure they exist before relying on them
  try {
    const request = await RenewalRequest.create({
      tenantId: member.tenantId, branchId: member.branchId, memberId: member._id, membershipPlanId: plan._id, planName: plan.name,
      amount: plan.price, upiId: account.upiId, utr,
    });
    logAudit(req, 'SUBMIT_RENEWAL', { type: 'RenewalRequest', id: request._id });
    return res.status(201).json(memberView(request));
  } catch (err) {
    if (err.code !== 11000) throw err;
    if (await RenewalRequest.exists({ memberId: member._id, status: 'awaiting_confirmation' })) {
      return res.status(409).json({ message: 'Your last payment is still waiting for the gym to confirm it.' });
    }
    return res.status(409).json(used);
  }
};

exports.cancel = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Request not found' });
  const request = await RenewalRequest.findOneAndUpdate(
    { _id: req.params.id, memberId: req.member._id, status: 'awaiting_confirmation' },
    { status: 'cancelled', decidedAt: new Date() },
    { returnDocument: 'after' },
  );
  if (!request) return res.status(404).json({ message: 'Request not found' });
  logAudit(req, 'CANCEL_RENEWAL', { type: 'RenewalRequest', id: request._id });
  return res.json(memberView(request));
};

// ---------- the staff ----------

// A branch manager reaches their branch; the owner the whole gym (or one branch).
const scoped = (req) => {
  const filter = { tenantId: req.scope.tenantId };
  if (req.scope.branchId) filter.branchId = req.scope.branchId;
  return filter;
};

exports.list = async (req, res) => {
  const status = q.oneOf(req.query.status, [...RenewalRequest.STATUSES, 'all'], 'status') || 'awaiting_confirmation';
  const filter = scoped(req);
  if (status !== 'all') filter.status = status;
  // Waiting ones oldest first (first come, first served); history newest first.
  const rows = await RenewalRequest.find(filter).sort({ createdAt: status === 'awaiting_confirmation' ? 1 : -1 }).limit(200)
    .populate('memberId', 'name memberCode phone membershipEnd').lean();
  res.json({
    requests: rows.map((r) => ({
      _id: r._id, status: r.status, planName: r.planName, amount: r.amount, utr: r.utr, upiId: r.upiId, branchId: r.branchId,
      createdAt: r.createdAt, decidedAt: r.decidedAt, decidedByName: r.decidedByName, reason: r.reason,
      member: r.memberId ? { _id: r.memberId._id, name: r.memberId.name, memberCode: r.memberId.memberCode, phone: r.memberId.phone, membershipEnd: r.memberId.membershipEnd || null } : null,
    })),
  });
};

// Takes the request out of the waiting list, once: two people pressing Confirm cannot extend the membership twice.
const claim = (req, status, extra = {}) => (mongoose.isValidObjectId(req.params.id)
  ? RenewalRequest.findOneAndUpdate(
    { ...scoped(req), _id: req.params.id, status: 'awaiting_confirmation' },
    { status, decidedBy: req.user._id, decidedByName: req.user.name, decidedAt: new Date(), ...extra },
    { returnDocument: 'after' },
  )
  : null);

const gone = async (req, res) => {
  const found = mongoose.isValidObjectId(req.params.id) && await RenewalRequest.exists({ ...scoped(req), _id: req.params.id });
  return found ? res.status(409).json({ message: 'This request has already been dealt with.' }) : res.status(404).json({ message: 'Request not found' });
};

const putBack = (request) => RenewalRequest.updateOne({ _id: request._id }, { status: 'awaiting_confirmation', decidedBy: null, decidedByName: '', decidedAt: null });

exports.confirm = async (req, res) => {
  const request = await claim(req, 'confirmed');
  if (!request) return gone(req, res);
  let result;
  try {
    const [member, plan] = await Promise.all([
      Member.findOne({ _id: request.memberId, tenantId: request.tenantId }),
      MembershipPlan.findOne({ _id: request.membershipPlanId, tenantId: request.tenantId }),
    ]);
    if (!member || !member.isActive) { await putBack(request); return res.status(409).json({ message: 'This member is deactivated. Reactivate them, or reject the request.' }); }
    if (!plan) { await putBack(request); return res.status(409).json({ message: 'That plan no longer exists. Reject the request and renew the member by hand.' }); }
    if (await MemberPayment.exists({ tenantId: request.tenantId, gatewayRef: request.utr, status: { $ne: 'failed' } })) {
      await putBack(request);
      return res.status(409).json({ message: 'A payment with this transaction number is already recorded. Check the payments list, then reject this request.' });
    }
    result = await applyRenewal({ member, plan, amount: request.amount, method: 'upi', upiId: request.upiId, gatewayRef: request.utr, keepRemaining: true });
  } catch (err) {
    await putBack(request);
    throw err;
  }
  await RenewalRequest.updateOne({ _id: request._id }, { paymentId: result.payment._id });
  logAudit(req, 'CONFIRM_RENEWAL', { type: 'Member', id: request.memberId, metadata: { requestId: request._id, paymentId: result.payment._id, amount: request.amount, membershipEnd: result.end } });
  return res.json({ status: 'confirmed', membershipEnd: result.end, payment: result.payment });
};

exports.reject = async (req, res) => {
  const reason = String(req.body?.reason || '').trim().slice(0, 200);
  if (!reason) return res.status(400).json({ message: 'Say why, so the member knows what to do.' });
  const request = await claim(req, 'rejected', { reason });
  if (!request) return gone(req, res);
  logAudit(req, 'REJECT_RENEWAL', { type: 'Member', id: request.memberId, metadata: { requestId: request._id, reason } });
  return res.json({ status: 'rejected' });
};
