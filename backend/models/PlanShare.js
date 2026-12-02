const mongoose = require('mongoose');

// A workout or diet plan a member has shared. Another member of the same gym types the code to see it and save their own copy.
// What is shared is a snapshot taken when the code was made (and refreshed if the owner shares again): editing the plan later does
// not silently change what other people were handed.
const planShareSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true },
  branchId: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true },
  memberId: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true },
  planId: { type: mongoose.Schema.Types.ObjectId, ref: 'MemberPlan', required: true },
  code: { type: String, required: true },
  type: { type: String, enum: ['workout', 'diet'], required: true },
  // The first name only: enough to know who sent it.
  sharedByName: { type: String, trim: true, default: '' },
  content: { type: mongoose.Schema.Types.Mixed, required: true },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

planShareSchema.index({ code: 1 }, { unique: true });
planShareSchema.index({ memberId: 1, planId: 1 }, { unique: true });
// The database removes a share once it has expired.
planShareSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

planShareSchema.plugin(require('../utils/tenantRefs'), { branchId: 'Branch', memberId: 'Member' });

module.exports = mongoose.model('PlanShare', planShareSchema);
