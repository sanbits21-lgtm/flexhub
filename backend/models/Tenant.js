const mongoose = require('mongoose');

const tenantSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
  // `slug` is the gym's subdomain (iron.example.com). When it changes, the old one is kept
  // here until `until`, so old links redirect instead of breaking (see utils/subdomain.js).
  previousSlugs: [{ _id: false, slug: String, until: Date }],
  // White-label look shown on the gym's login page and in its staff website.
  brand: {
    color: { type: String, default: '' },
    // Optional second colour: with it the accent becomes a linear gradient from `color` to `color2`.
    color2: { type: String, default: '' },
    gradientAngle: { type: Number, enum: [90, 135, 180], default: 135 },
    // Page colours per theme, each a pair (background + text) or empty = the FitzyClub defaults. See utils/subdomain.js (cleanTheme).
    theme: {
      darkBg: { type: String, default: '' }, darkFg: { type: String, default: '' }, darkCard: { type: String, default: '' },
      lightBg: { type: String, default: '' }, lightFg: { type: String, default: '' }, lightCard: { type: String, default: '' },
    },
    logoUrl: { type: String, default: '' },
    // Name shown in place of the registered gym name (menu, login page, browser tab). Empty = the registered name.
    displayName: { type: String, trim: true, maxlength: 40, default: '' },
    // File name of an uploaded logo (see utils/photos.js, folder tenant-logos). Never sent to clients: they get a served URL.
    logoFile: { type: String, default: '' },
    tagline: { type: String, trim: true, maxlength: 80, default: '' },
  },
  // Notices to members (see models/Announcement.js). The renewal reminder is automatic and off until the owner turns it on.
  notices: {
    reminders: {
      enabled: { type: Boolean, default: false },
      daysBefore: { type: [Number], default: [7, 3, 1] },
      expiringText: { type: String, trim: true, maxlength: 300, default: '' },
      expiredText: { type: String, trim: true, maxlength: 300, default: '' },
    },
  },
  // The gym's own member app address, if its owner set one. Empty = the platform's, else the automatic one.
  memberAppUrl: { type: String, trim: true, maxlength: 300, default: '' },
  // The gym's own extra member fields (see utils/memberFields.js). Values live on each member.
  memberFields: [{
    _id: false,
    key: { type: String, required: true },
    label: { type: String, required: true, trim: true, maxlength: 40 },
    type: { type: String, enum: ['text', 'number', 'date'], default: 'text' },
  }],
  contactEmail: { type: String, required: true, lowercase: true, trim: true },
  contactPhone: { type: String, trim: true },
  billingPlan: { type: String, enum: ['trial', 'basic', 'pro', 'enterprise'], default: 'trial' },
  billingStatus: { type: String, enum: ['active', 'past_due', 'suspended', 'cancelled'], default: 'active' },
  maxBranches: { type: Number, default: 1 },
  // Free-trial terms. No end date = never expires (gyms created by platform staff);
  // `maxMembers` unset = uncapped. Both are cleared when the gym moves to a paid plan.
  trialEndsAt: { type: Date },
  maxMembers: { type: Number },
  // When a PAID plan runs out (trials use `trialEndsAt`). Unset = never expires. Set when a package
  // is granted and pushed forward on each renewal (see tenantController.renew).
  planEndsAt: { type: Date },
  // Which "ending soon" email was last sent for which end date, so each stage goes out once and a
  // renewal (new end date) starts the sequence again. See utils/expiryNotices.js.
  expiryNotice: { _id: false, stage: Number, forEnd: Date, sentAt: Date },
  signupSource: { type: String, enum: ['platform', 'self'], default: 'platform' },
  // Self-registered gyms wait here until a platform administrator approves them. Everything
  // else (and every gym that existed before approvals) is 'approved'.
  approvalStatus: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'approved' },
  // The package picked on the registration page, and the one actually granted at approval
  // (name kept as a snapshot so renaming or deleting a package never rewrites history).
  requestedPackageId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPackage' },
  packageId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPackage' },
  packageName: { type: String, trim: true },
  approvedAt: { type: Date },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  rejectionReason: { type: String, trim: true, maxlength: 200 },
  // Own UPI collection details — no payment gateway involved. A QR/deep-link is
  // generated client-side from upiId; upiPaymentLink is an optional fallback (e.g. a
  // GPay/PhonePe business payment page) for tenants who'd rather paste an existing link.
  // Payment confirmation is manual (staff marks it paid after the member shows proof),
  // since there's no gateway callback to verify against.
  upiId: { type: String, trim: true, default: '' },
  upiPaymentLink: { type: String, trim: true, default: '' },
  // Per-tenant overrides of backend/config/featureRegistry.js — platform-admin only
  // (see backend/routes/tenants.js GET/PUT /:id/features). Sparse by design: an empty
  // map means every flag sits at its registry default, so existing tenants are
  // unaffected until a platform-admin explicitly overrides something. Resolved via
  // backend/utils/features.js resolveFeatures(), never read directly.
  features: { type: Map, of: Boolean, default: {} },
  // The owner's choice to show members the rough split between men and women inside (only ever when the gym is busy).
  showGenderSplit: { type: Boolean, default: false },
  isActive: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

tenantSchema.index({ isActive: 1 });
tenantSchema.index({ 'previousSlugs.slug': 1 });

module.exports = mongoose.model('Tenant', tenantSchema);
