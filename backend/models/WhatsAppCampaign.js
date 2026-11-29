const mongoose = require('mongoose');

// A WhatsApp campaign a gym has set up for itself: who it goes to, which of the gym's own approved templates it uses, what fills each
// placeholder, and (optionally) a daily time to send it by itself. The two renewal reminders (plan ending, plan ended) are built in and
// live in WhatsAppConfig; everything else a gym wants to send (birthday wishes, welcome, payment due, offers) is a campaign.

// Who a campaign goes to. The gym picks one; the server works out the members each time it runs.
const AUDIENCES = ['expiring', 'expired', 'birthday', 'new_member', 'pending_payment', 'inactive', 'all'];

// What can fill a template placeholder, in order ({{1}}, {{2}}, ...). `text` is a fixed phrase the gym types.
const PARAM_SOURCES = ['firstName', 'fullName', 'gym', 'branch', 'endDate', 'daysLeft', 'plan', 'amountDue', 'memberCode', 'text'];

const paramSchema = new mongoose.Schema({
  source: { type: String, enum: PARAM_SOURCES, required: true },
  text: { type: String, trim: true, maxlength: 60, default: '' },
}, { _id: false });

const campaignSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  // 'utility' = a service message about the member's own membership (reminders, receipts, welcome): the gym's confirmation is enough.
  // 'marketing' = offers and wishes: each member must have agreed to them themselves. A MARKETING template is always treated this way.
  type: { type: String, enum: ['utility', 'marketing'], default: 'utility' },
  audience: {
    kind: { type: String, enum: AUDIENCES, required: true },
    days: { type: Number, default: null }, // window: ending within / joined within / quiet for this many days
    branchId: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null }, // null = every branch
  },
  template: {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    lang: { type: String, trim: true, maxlength: 12, default: 'en' },
    paramCount: { type: Number, min: 0, max: 10, default: 0 },
    category: { type: String, default: '' }, // as WhatsApp reports it: UTILITY, MARKETING, AUTHENTICATION
  },
  params: { type: [paramSchema], default: [] },
  // The same member is not sent this campaign again within this many days.
  resendAfterDays: { type: Number, min: 1, max: 3650, default: 3 },
  auto: {
    enabled: { type: Boolean, default: false },
    hour: { type: Number, min: 0, max: 23, default: 9 }, // India time
    lastRunDate: { type: String, default: '' },
    lastRunAt: { type: Date, default: null },
    lastResult: { type: String, default: '' },
  },
  isActive: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

campaignSchema.index({ tenantId: 1, isActive: 1 });
campaignSchema.index({ 'auto.enabled': 1, 'auto.hour': 1 });

const Model = mongoose.model('WhatsAppCampaign', campaignSchema);
module.exports = Model;
module.exports.AUDIENCES = AUDIENCES;
module.exports.PARAM_SOURCES = PARAM_SOURCES;
