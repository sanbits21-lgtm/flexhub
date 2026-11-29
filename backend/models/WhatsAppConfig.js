const mongoose = require('mongoose');

// One gym's own WhatsApp Business (Cloud API) connection. The gym buys and owns the WhatsApp number and account; FitzyClub only
// holds the credentials it is given, encrypted, to send that gym's messages. Kept apart from Tenant so nothing that reads a tenant
// (and nothing sent to an app) can ever carry these fields along.
const templateSchema = new mongoose.Schema({
  name: { type: String, trim: true, maxlength: 100, default: '' },
  lang: { type: String, trim: true, maxlength: 12, default: 'en' },
  // How many {{n}} placeholders the approved template has (known when it was picked from the gym's own list)
  paramCount: { type: Number, min: 0, max: 10, default: 4 },
}, { _id: false });

// Optional automatic daily send of one of the two built-in reminders.
const autoSchema = new mongoose.Schema({
  enabled: { type: Boolean, default: false },
  hour: { type: Number, min: 0, max: 23, default: 9 }, // India time
  days: { type: Number, min: 1, max: 90, default: 7 }, // ending within / ended in the last
  lastRunDate: { type: String, default: '' },
  lastRunAt: { type: Date, default: null },
  lastResult: { type: String, default: '' },
}, { _id: false });

const whatsAppConfigSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, unique: true },
  phoneNumberId: { type: String, trim: true, required: true },
  wabaId: { type: String, trim: true, default: '' },
  tokenEnc: { type: String, required: true }, // the access token, encrypted (utils/secretBox.js); never sent to any client
  appSecretEnc: { type: String, default: '' }, // lets the webhook prove a message really came from Meta
  displayPhone: { type: String, default: '' },
  verifiedName: { type: String, default: '' },
  quality: { type: String, default: '' },
  // The gym's own template for each kind of reminder: the member's first name, the gym, the end date and a "3 days left" label
  templates: { expiring: { type: templateSchema, default: () => ({}) }, expired: { type: templateSchema, default: () => ({}) } },
  // The most messages this gym lets itself send in 24 hours, to control what it pays Meta. Never above the server's own ceiling.
  dailyLimit: { type: Number, min: 1, default: null },
  auto: { expiring: { type: autoSchema, default: () => ({ days: 7 }) }, expired: { type: autoSchema, default: () => ({ days: 30 }) } },
  // The gym says its members agreed to receive WhatsApp messages from it. Nothing is sent until this is confirmed.
  consentConfirmedAt: { type: Date, default: null },
  consentConfirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  // Meta calls this address with delivery receipts and replies. The id is in the address, the token proves it is Meta's setup call.
  hookId: { type: String, required: true, unique: true },
  verifyToken: { type: String, required: true },
  lastError: { type: String, default: '' },
  lastCheckedAt: { type: Date, default: null },
  // Set while a send is running, so a double click (or two staff) cannot message the same people twice. Expires by itself if a send dies.
  sendingUntil: { type: Date, default: null },
  connectedAt: { type: Date, default: Date.now },
}, { timestamps: true });

module.exports = mongoose.model('WhatsAppConfig', whatsAppConfigSchema);
