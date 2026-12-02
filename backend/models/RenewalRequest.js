const mongoose = require('mongoose');

// A member says "I have paid for my next period by UPI, here is the transaction number". Nothing about the membership changes until
// staff, who can see the money arrive in the gym's account, confirm it.
const STATUSES = ['awaiting_confirmation', 'confirmed', 'rejected', 'cancelled'];

const renewalRequestSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true },
  branchId: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true },
  memberId: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true },
  membershipPlanId: { type: mongoose.Schema.Types.ObjectId, ref: 'MembershipPlan', required: true },
  planName: { type: String, required: true },
  // The price at the moment the member paid, set by the server. A later price change does not alter what they were asked for.
  amount: { type: Number, required: true },
  // Where the member was told to send the money.
  upiId: { type: String, required: true },
  utr: { type: String, required: true },
  status: { type: String, enum: STATUSES, default: 'awaiting_confirmation' },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  decidedByName: { type: String, default: '' },
  decidedAt: { type: Date, default: null },
  reason: { type: String, default: '' },
  paymentId: { type: mongoose.Schema.Types.ObjectId, ref: 'MemberPayment', default: null },
}, { timestamps: true });

renewalRequestSchema.index({ tenantId: 1, branchId: 1, status: 1, createdAt: -1 });
renewalRequestSchema.index({ memberId: 1, createdAt: -1 });
// One payment can pay for one renewal: a transaction number is accepted once per gym unless the earlier use was refused or withdrawn.
renewalRequestSchema.index({ tenantId: 1, utr: 1 }, { unique: true, partialFilterExpression: { status: { $in: ['awaiting_confirmation', 'confirmed'] } } });
// And a member waits for one answer at a time.
renewalRequestSchema.index({ memberId: 1 }, { unique: true, name: 'one_waiting_per_member', partialFilterExpression: { status: 'awaiting_confirmation' } });

renewalRequestSchema.plugin(require('../utils/tenantRefs'), { branchId: 'Branch', memberId: 'Member', membershipPlanId: 'MembershipPlan' });

module.exports = mongoose.model('RenewalRequest', renewalRequestSchema);
module.exports.STATUSES = STATUSES;
