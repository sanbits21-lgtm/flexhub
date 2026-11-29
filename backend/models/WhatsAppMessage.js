const mongoose = require('mongoose');

// One WhatsApp message sent for a gym: who it went to, which reminder, and what became of it. Only the last digits of the phone
// are kept (the member record has the number). Old rows fall away after six months.
const whatsAppMessageSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true },
  branchId: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null },
  memberId: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', default: null },
  kind: { type: String, enum: ['expiring', 'expired', 'campaign', 'test'], required: true },
  campaignId: { type: mongoose.Schema.Types.ObjectId, ref: 'WhatsAppCampaign', default: null },
  campaignName: { type: String, default: '' },
  auto: { type: Boolean, default: false }, // sent by the daily schedule, not by a person
  template: { type: String, default: '' },
  phoneLast4: { type: String, default: '' },
  waMessageId: { type: String, default: '', index: true },
  status: { type: String, enum: ['sent', 'delivered', 'read', 'failed'], required: true },
  error: { type: String, default: '' },
  sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 183 },
});

whatsAppMessageSchema.index({ tenantId: 1, createdAt: -1 });
whatsAppMessageSchema.index({ tenantId: 1, memberId: 1, kind: 1, createdAt: -1 });
whatsAppMessageSchema.index({ tenantId: 1, campaignId: 1, memberId: 1, createdAt: -1 });

module.exports = mongoose.model('WhatsAppMessage', whatsAppMessageSchema);
