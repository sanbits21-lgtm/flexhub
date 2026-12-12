// Giving a member their next membership period and recording the money. Used when staff renew at the desk and when staff confirm a
// payment a member made from their app, so the two can never work out the dates differently.
const Member = require('../models/Member');
const MemberPayment = require('../models/MemberPayment');
const { addPlanDuration } = require('./planDuration');
const { newInvoiceNumber } = require('./invoiceNumber');

// Renewing early onto the SAME plan extends from the existing expiry so unused days
// aren't burned. Switching to a DIFFERENT plan is treated as a correction/change, not
// a top-up — it starts today regardless of remaining time, so a wrong plan picked by
// mistake can actually be fixed rather than just queuing the right plan up behind it.
// An already-lapsed membership always restarts from today either way. Same
// calendar-month math as onboarding (utils/planDuration.js), never a fixed day count.
//
// `keepRemaining` is for a member paying from their app: they are buying their NEXT period, not correcting a mistake, so it
// starts when the current one ends whichever plan they pick. Without it, choosing another plan would throw away days already paid for.
const nextPeriod = (member, plan, now = new Date(), { keepRemaining = false } = {}) => {
  const isPlanChange = member.membershipPlanId && String(member.membershipPlanId) !== String(plan._id);
  const start = (keepRemaining || !isPlanChange) && member.membershipEnd && new Date(member.membershipEnd) > now
    ? new Date(member.membershipEnd)
    : now;
  return { start, end: addPlanDuration(start, plan.durationUnit) };
};

/**
 * Records a paid payment and extends the membership. `filter` narrows which member may be updated (the caller's scope).
 *
 * The payment is written first. If that fails nothing has changed and it is safe to try again; the other way round, a failure
 * left the membership already extended, and trying again extended it a second time for one payment. If extending then fails, the
 * payment just written is taken back out.
 */
const applyRenewal = async ({ member, plan, amount, method, upiId, gatewayRef, keepRemaining = false, filter = { _id: member._id, tenantId: member.tenantId } }) => {
  const now = new Date();
  const { start, end } = nextPeriod(member, plan, now, { keepRemaining });
  const payment = await MemberPayment.create({
    tenantId: member.tenantId,
    branchId: member.branchId,
    memberId: member._id,
    membershipPlanId: plan._id,
    amount: amount != null ? amount : plan.price,
    method,
    upiId,
    gatewayRef,
    status: 'paid',
    invoiceNumber: newInvoiceNumber(),
    paidAt: now,
  });
  let updated;
  try {
    updated = await Member.findOneAndUpdate(
      filter,
      { membershipPlanId: plan._id, membershipStart: start, membershipEnd: end, membershipStatus: 'active' },
      { returnDocument: 'after' },
    ).select('-password');
    if (!updated) throw Object.assign(new Error('Member not found'), { status: 404 });
  } catch (err) {
    await MemberPayment.deleteOne({ _id: payment._id }).catch((e) => console.error(`Renewal: payment ${payment._id} was recorded but the membership was not extended, and the payment could not be removed: ${e.message}`));
    throw err;
  }
  return { updated, payment, start, end };
};

module.exports = { applyRenewal, nextPeriod };
