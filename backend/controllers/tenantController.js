const Tenant = require('../models/Tenant');
const SubscriptionPackage = require('../models/SubscriptionPackage');
const User = require('../models/User');
const { logAudit } = require('../utils/audit');
const { FEATURE_REGISTRY } = require('../config/featureRegistry');
const { resolveFeatures } = require('../utils/features');
const { cleanSlug, changeSlug, isSlugFree } = require('../utils/subdomain');
const { getSettings, whole } = require('../utils/platformSettings');
const { templated } = require('../utils/mailer');
const { gymLoginUrl } = require('../utils/links');
const { addMonths } = require('../utils/subscription');
const { ownerEmails, fmt } = require('../utils/expiryNotices');
const TenantSubscriptionInvoice = require('../models/TenantSubscriptionInvoice');

// Unlike every other collection (which has its own `tenantId` field pointing back to a
// Tenant), a Tenant document's own identity IS the tenant id — its key is `_id`, not
// `tenantId`. Spreading req.scope directly into a Tenant query (as every other controller
// correctly does for its own collection) silently matches nothing whenever scope.tenantId
// is set, since no Tenant document has that field. This translates scope -> `_id` instead.
const scopeToTenantFilter = (scope) => {
  if (scope.tenantId === undefined) return {};
  if (scope.tenantId && typeof scope.tenantId === 'object' && scope.tenantId.$in) {
    return { _id: { $in: scope.tenantId.$in } };
  }
  return { _id: scope.tenantId };
};

// For single-document lookups by :id, combine with $and rather than object-spreading two
// `_id` keys into one literal (the second would silently clobber the first).
const tenantByIdFilter = (req) => {
  const scopeFilter = scopeToTenantFilter(req.scope);
  if (Object.keys(scopeFilter).length === 0) return { _id: req.params.id };
  return { $and: [{ _id: req.params.id }, scopeFilter] };
};

exports.list = async (req, res) => {
  const tenants = await Tenant.find(scopeToTenantFilter(req.scope)).sort({ createdAt: -1 })
    .populate('requestedPackageId', 'name price billingMonths trialDays maxBranches maxMembers');
  // For gyms awaiting approval, say whether the owner has confirmed their email yet.
  const pendingIds = tenants.filter((t) => t.approvalStatus === 'pending').map((t) => t._id);
  const owners = pendingIds.length
    ? await User.find({ tenantId: { $in: pendingIds }, role: 'tenant-admin' }).select('tenantId name email emailVerified').lean()
    : [];
  const ownerOf = new Map(owners.map((o) => [String(o.tenantId), o]));
  res.json(tenants.map((t) => {
    const o = ownerOf.get(String(t._id));
    return { ...t.toObject(), owner: o ? { name: o.name, email: o.email, emailVerified: o.emailVerified !== false } : undefined };
  }));
};

exports.getOne = async (req, res) => {
  const tenant = await Tenant.findOne(tenantByIdFilter(req));
  if (!tenant) return res.status(404).json({ message: 'Tenant not found' });
  res.json(tenant);
};

// Onboards a tenant AND its first Tenant Admin in one call.
exports.create = async (req, res) => {
  const { name, contactEmail, contactPhone, billingPlan, maxBranches, admin } = req.body;
  const slug = cleanSlug(req.body.slug);
  if (!(await isSlugFree(slug))) return res.status(409).json({ message: 'That address is already taken.' });

  // A package gives the gym its limits and starts it like an approval does: a trial when the package has one, otherwise a paid
  // period from today. Without a package the plan and branch limit typed on the form are used.
  let terms = { billingPlan, maxBranches };
  if (req.body.packageId) {
    const pkg = await SubscriptionPackage.findById(req.body.packageId);
    if (!pkg) return res.status(400).json({ message: 'That package does not exist.' });
    const trial = pkg.trialDays > 0;
    terms = {
      packageId: pkg._id, packageName: pkg.name,
      billingPlan: trial ? 'trial' : 'basic',
      maxBranches: pkg.maxBranches, maxMembers: pkg.maxMembers ?? undefined,
      trialEndsAt: trial ? new Date(Date.now() + pkg.trialDays * 86400000) : undefined,
      planEndsAt: trial ? undefined : addMonths(new Date(), pkg.billingMonths || 1),
    };
  }

  const tenant = await Tenant.create({
    name, slug, contactEmail, contactPhone, ...terms,
    createdBy: req.user._id,
  });

  // No password given (the normal case, from the Onboard form): a random one is emailed. The owner is encouraged to change it but
  // is not forced to. A script that passes one itself gets exactly that, with no email.
  const generated = !admin.password;
  const password = admin.password || require('../utils/tempPassword').generateTempPassword(12);
  const tenantAdmin = await User.create({
    name: admin.name,
    email: admin.email,
    phone: admin.phone,
    password,
    role: 'tenant-admin',
    tenantId: tenant._id,
  });
  let welcomeEmailSent = null; // null: no email was meant to go
  if (generated) {
    welcomeEmailSent = await templated({
      to: admin.email,
      subject: `Welcome to FitzyClub: ${tenant.name} is ready`,
      heading: `Welcome, ${admin.name}`,
      body: `${tenant.name} has been set up. Sign in with this email address and the temporary password ${password}. `
        + 'For your security, please change it after you sign in (open your profile and choose Change password), or use "Forgot password" on the sign-in page. If you did not expect this email, ignore it and tell us.',
      buttonText: 'Sign in',
      buttonUrl: gymLoginUrl(tenant, req),
    });
  }

  // Only for a platform-admin ALREADY scoped to specific tenants (managedTenantIds
  // non-empty) — they'd otherwise immediately lose visibility into a tenant they just
  // created, since scopeContext filters strictly to that list. Critically, this must
  // NOT run for an unscoped platform-admin (empty managedTenantIds = sees every
  // tenant): adding their first entry here would flip scopeContext from "unscoped" to
  // "scoped to just this one," silently hiding every other tenant they could see a
  // moment ago. This was a real bug — creating a tenant made every older tenant vanish
  // from the list for any platform-admin who hadn't been deliberately scoped down yet.
  if (req.user.role === 'platform-admin' && req.user.managedTenantIds?.length) {
    await User.updateOne({ _id: req.user._id }, { $addToSet: { managedTenantIds: tenant._id } });
  }

  logAudit(req, 'CREATE_TENANT', { type: 'Tenant', id: tenant._id, metadata: { tenantAdminId: tenantAdmin._id, welcomeEmailSent } });
  // The password itself is never returned. If the email did not go, use "Reset owner password" to hand one over.
  res.status(201).json({ tenant, tenantAdmin: { ...tenantAdmin.toObject(), password: undefined }, welcomeEmailSent });
};

exports.update = async (req, res) => {
  const { name, contactEmail, contactPhone, billingPlan, billingStatus, maxBranches, isActive, slug, trialEndsAt, maxMembers, planEndsAt } = req.body;
  const badPhone = await require('../utils/phoneNumber').phoneEditProblem(Tenant, tenantByIdFilter(req), contactPhone, 'contactPhone');
  if (badPhone) return res.status(400).json({ message: badPhone });
  const changes = { name, contactEmail, contactPhone, billingPlan, billingStatus, maxBranches, isActive };
  // Moving to a paid plan ends the trial and lifts its member cap, unless told otherwise.
  if (billingPlan && billingPlan !== 'trial') {
    changes.trialEndsAt = null;
    if (maxMembers === undefined) {
      // Only a gym coming off its trial loses the trial cap; a paid gym keeps the cap it bought.
      const current = await Tenant.findOne(tenantByIdFilter(req)).select('billingPlan');
      if (current?.billingPlan === 'trial') changes.maxMembers = null;
    }
  }
  if (trialEndsAt !== undefined) changes.trialEndsAt = trialEndsAt ? new Date(trialEndsAt) : null;
  if (maxMembers !== undefined) changes.maxMembers = maxMembers ? Number(maxMembers) : null;
  if (planEndsAt !== undefined) changes.planEndsAt = planEndsAt ? new Date(planEndsAt) : null;
  // Moving a gym onto a package gives it that package's limits and makes it live now (no new
  // trial), whatever plan or limits were typed alongside.
  if (req.body.packageId) {
    const pkg = await SubscriptionPackage.findById(req.body.packageId);
    if (!pkg) return res.status(400).json({ message: 'That package does not exist.' });
    Object.assign(changes, {
      packageId: pkg._id, packageName: pkg.name, billingPlan: 'basic',
      maxBranches: pkg.maxBranches, maxMembers: pkg.maxMembers ?? null, trialEndsAt: null,
      planEndsAt: addMonths(new Date(), pkg.billingMonths || 1),
    });
  }
  const tenant = await Tenant.findOneAndUpdate(tenantByIdFilter(req), changes, { returnDocument: 'after' });
  if (!tenant) return res.status(404).json({ message: 'Tenant not found' });
  // Platform staff may rename a gym's address at any time (the old one redirects for 90 days).
  if (slug !== undefined && await changeSlug(tenant, slug)) {
    await tenant.save();
    logAudit(req, 'CHANGE_TENANT_SLUG', { type: 'Tenant', id: tenant._id, metadata: { to: tenant.slug } });
  }
  logAudit(req, 'UPDATE_TENANT', { type: 'Tenant', id: tenant._id });
  res.json(tenant);
};

// Lets a self-registered gym in. The trial clock starts now (not at signup), with the
// platform's current terms unless the approver overrides them for this one gym.
exports.approve = async (req, res) => {
  const tenant = await Tenant.findOne(tenantByIdFilter(req));
  if (!tenant) return res.status(404).json({ message: 'Tenant not found' });
  if (tenant.approvalStatus === 'approved') return res.status(409).json({ message: 'This gym is already approved.' });
  const owner = await User.findOne({ tenantId: tenant._id, role: 'tenant-admin' }).sort({ createdAt: 1 });
  // Normally the owner proves their email first. An approver who knows the gym (or when mail is
  // not set up, so no link was ever delivered) can vouch for it: that confirms the email too,
  // since an unconfirmed owner could not sign in even after approval.
  const vouched = !!owner && owner.emailVerified === false;
  if (vouched) {
    if (req.body?.confirmEmail !== true) {
      return res.status(400).json({ message: 'The owner has not confirmed their email address yet.', code: 'EMAIL_NOT_CONFIRMED' });
    }
    owner.emailVerified = true;
    owner.emailVerifyExpires = undefined;
    await owner.save();
  }
  const s = await getSettings();
  const body = req.body || {};
  // The package the gym asked for, unless the approver picks another. Its terms are the
  // defaults; anything the approver types for this one gym wins over them.
  const wantedId = body.packageId || tenant.requestedPackageId;
  const pkg = wantedId ? await SubscriptionPackage.findById(wantedId) : null;
  if (body.packageId && !pkg) return res.status(400).json({ message: 'That package does not exist.' });
  const terms = pkg
    ? { days: pkg.trialDays, maxMembers: pkg.maxMembers ?? null, maxBranches: pkg.maxBranches }
    : { days: s.trialDays, maxMembers: s.trialMaxMembers, maxBranches: s.trialMaxBranches };
  // 0 trial days (packages only) means live from approval; null members means unlimited.
  const days = whole(body.trialDays ?? terms.days, 'Trial length', pkg ? 0 : 1, 365);
  const members = body.maxMembers === undefined ? terms.maxMembers : body.maxMembers === null ? null : whole(body.maxMembers, 'Member limit', 1, 100000);
  tenant.maxMembers = members ?? undefined;
  tenant.maxBranches = whole(body.maxBranches ?? terms.maxBranches, 'Branch limit', 1, 100);
  tenant.approvalStatus = 'approved';
  tenant.approvedAt = new Date();
  tenant.approvedBy = req.user._id;
  tenant.rejectionReason = undefined;
  tenant.packageId = pkg ? pkg._id : undefined;
  tenant.packageName = pkg ? pkg.name : undefined;
  // Billing itself happens outside the app: a package with no trial is simply live from now.
  tenant.billingPlan = days > 0 ? 'trial' : 'basic';
  tenant.trialEndsAt = days > 0 ? new Date(Date.now() + days * 86400000) : undefined;
  // A package with no trial is a paid period from today; a trial has no plan end yet.
  tenant.planEndsAt = days === 0 && pkg ? addMonths(new Date(), pkg.billingMonths || 1) : undefined;
  tenant.expiryNotice = undefined;
  await tenant.save();
  if (owner) {
    const limit = tenant.maxMembers ? `up to ${tenant.maxMembers} members` : 'unlimited members';
    const what = days > 0 ? `Your ${days}-day free trial` : `Your ${pkg?.name || 'plan'} package`;
    templated({
      to: owner.email,
      subject: `${tenant.name} is approved on FitzyClub`,
      heading: 'You are in!',
      body: `${tenant.name} has been approved. ${what} starts now (${limit}). Sign in with the email and password you registered with.`,
      buttonText: 'Sign in',
      buttonUrl: gymLoginUrl(tenant, req),
    });
  }
  logAudit(req, 'APPROVE_TENANT', { type: 'Tenant', id: tenant._id, metadata: { trialDays: days, maxMembers: tenant.maxMembers, maxBranches: tenant.maxBranches, package: pkg?.name, emailConfirmedByApprover: vouched } });
  res.json(tenant);
};

// Records a payment received outside the app and pushes the plan end forward. Works from today
// when the plan has already run out (a late payer does not get the gap for free) and from the
// current end otherwise (paying early loses nothing). On a trial it turns the gym into a paid one.
exports.renew = async (req, res) => {
  const tenant = await Tenant.findOne(tenantByIdFilter(req));
  if (!tenant) return res.status(404).json({ message: 'Tenant not found' });
  if (tenant.approvalStatus !== 'approved') return res.status(409).json({ message: 'Approve this gym before renewing it.' });
  const pkg = tenant.packageId ? await SubscriptionPackage.findById(tenant.packageId) : null;
  const body = req.body || {};
  const months = whole(body.months ?? pkg?.billingMonths ?? 1, 'Months', 1, 60);
  const amount = Number(body.amount ?? pkg?.price ?? 0);
  if (!Number.isFinite(amount) || amount < 0 || amount > 10_000_000) return res.status(400).json({ message: 'Amount must be between 0 and 1,00,00,000.' });

  const now = new Date();
  const wasTrial = tenant.billingPlan === 'trial';
  const from = !wasTrial && tenant.planEndsAt && tenant.planEndsAt > now ? tenant.planEndsAt : now;
  const end = addMonths(from, months);
  tenant.planEndsAt = end;
  tenant.expiryNotice = undefined;
  if (wasTrial) {
    tenant.billingPlan = 'basic';
    tenant.trialEndsAt = undefined;
    if (!tenant.packageId) tenant.maxMembers = undefined; // same rule as moving to a paid plan by hand
  }
  if (tenant.billingStatus === 'past_due') tenant.billingStatus = 'active';
  await tenant.save();
  const invoice = await TenantSubscriptionInvoice.create({
    tenantId: tenant._id, billingPlan: tenant.packageName || tenant.billingPlan, periodStart: from, periodEnd: end, amount, status: 'paid',
  });

  const to = await ownerEmails(tenant);
  await Promise.all(to.map((email) => templated({
    to: email,
    subject: `${tenant.name} is renewed until ${fmt(end)}`,
    heading: 'Thank you, you are renewed',
    body: `${tenant.name}${tenant.packageName ? ` (${tenant.packageName})` : ''} is active until ${fmt(end)}.`,
  })));
  logAudit(req, 'RENEW_TENANT', { type: 'Tenant', id: tenant._id, metadata: { months, amount, until: end } });
  res.json({ tenant, invoice });
};

exports.reject = async (req, res) => {
  const tenant = await Tenant.findOne(tenantByIdFilter(req));
  if (!tenant) return res.status(404).json({ message: 'Tenant not found' });
  if (tenant.approvalStatus === 'approved') return res.status(409).json({ message: 'This gym is already approved. Suspend it instead.' });
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 200) : '';
  tenant.approvalStatus = 'rejected';
  tenant.rejectionReason = reason || undefined;
  await tenant.save();
  const owner = await User.findOne({ tenantId: tenant._id, role: 'tenant-admin' }).sort({ createdAt: 1 });
  if (owner) {
    templated({
      to: owner.email,
      subject: `Your FitzyClub registration for ${tenant.name}`,
      heading: 'We could not approve your registration',
      body: `${reason ? `Reason: ${reason}. ` : ''}If you think this is a mistake, please reply to this email or contact support.`,
    });
  }
  logAudit(req, 'REJECT_TENANT', { type: 'Tenant', id: tenant._id, metadata: { reason } });
  res.json(tenant);
};

exports.suspend = async (req, res) => {
  const tenant = await Tenant.findOneAndUpdate(
    tenantByIdFilter(req),
    { billingStatus: 'suspended', isActive: false },
    { returnDocument: 'after' }
  );
  if (!tenant) return res.status(404).json({ message: 'Tenant not found' });
  logAudit(req, 'SUSPEND_TENANT', { type: 'Tenant', id: tenant._id });
  res.json(tenant);
};

// Workspace — the per-tenant feature-flag UI (frontend/src/pages/platform/Workspace.jsx).
// Both endpoints ride on this router's existing requireRole('super-admin',
// 'platform-admin'), so nothing extra is needed to keep this platform-admin-only.
exports.getFeatures = async (req, res) => {
  const tenant = await Tenant.findOne(tenantByIdFilter(req)).select('name features');
  if (!tenant) return res.status(404).json({ message: 'Tenant not found' });
  res.json({
    tenantId: tenant._id,
    tenantName: tenant.name,
    registry: FEATURE_REGISTRY,
    // resolved = what's actually in effect; overrides = only the keys this tenant
    // deviates from the registry default on (what the checkboxes actually persist).
    resolved: resolveFeatures(tenant),
    overrides: Object.fromEntries(tenant.features || []),
  });
};

exports.updateFeatures = async (req, res) => {
  const updates = req.body.features === undefined ? {} : req.body.features;
  if (updates === null || typeof updates !== 'object' || Array.isArray(updates)) {
    return res.status(400).json({ message: 'features must be an object of { feature: true | false | null }' });
  }
  const unknown = Object.keys(updates).filter((key) => !FEATURE_REGISTRY[key]);
  if (unknown.length) {
    return res.status(400).json({ message: `Unknown feature key(s): ${unknown.join(', ')}` });
  }
  // Strictly true, false, or null. Anything else used to be coerced (the text "false" is truthy, so it would have switched a
  // feature ON), which is the wrong way for a release switch to fail. Nothing is applied unless every value is valid.
  const notSwitches = Object.entries(updates).filter(([, v]) => v !== true && v !== false && v !== null).map(([k]) => k);
  if (notSwitches.length) {
    return res.status(400).json({ message: `Use true, false or null (back to the default) for: ${notSwitches.join(', ')}` });
  }

  // Full document, not .select('features') — tenant.save() below runs full schema
  // validation, which would fail on required fields (name/slug/contactEmail) that a
  // partial-select doc never loaded in the first place.
  const tenant = await Tenant.findOne(tenantByIdFilter(req));
  if (!tenant) return res.status(404).json({ message: 'Tenant not found' });

  const before = resolveFeatures(tenant);
  for (const [key, value] of Object.entries(updates)) {
    // null removes this gym's override, so it follows the platform default again (including any later change to that default)
    if (value === null) tenant.features.delete(key);
    else tenant.features.set(key, value);
  }
  await tenant.save();
  const after = resolveFeatures(tenant);

  // Only the keys that actually changed value — a support ticket needs "what changed,"
  // not "the whole registry was resent."
  const changed = Object.fromEntries(
    Object.keys(updates)
      .filter((key) => before[key] !== after[key])
      .map((key) => [key, { from: before[key], to: after[key] }])
  );
  logAudit(req, 'UPDATE_TENANT_FEATURES', { type: 'Tenant', id: tenant._id, metadata: { changed } });

  res.json({ resolved: after, overrides: Object.fromEntries(tenant.features) });
};

// Creates an additional Tenant Admin for an existing tenant.
// Gives a gym on a free trial more time: add days (from the later of today and the current end, so extending an
// ended trial counts from today, not from a date in the past), or set the day it ends. The owner is told, and the
// reminder emails start again for the new end date. A gym on a paid plan has no trial; that is what Renew is for.
exports.extendTrial = async (req, res) => {
  const tenant = await Tenant.findOne(tenantByIdFilter(req));
  if (!tenant) return res.status(404).json({ message: 'Tenant not found' });
  if (tenant.approvalStatus !== 'approved') return res.status(409).json({ message: 'Approve this gym before extending its trial.' });
  if (tenant.billingPlan !== 'trial') return res.status(409).json({ message: 'This gym is not on a free trial. Use Renew to extend a paid plan.' });

  const now = Date.now();
  const previous = tenant.trialEndsAt ? tenant.trialEndsAt.getTime() : null;
  let next;
  if (req.body.days !== undefined) {
    next = Math.max(now, previous || 0) + req.body.days * 86400000;
  } else {
    next = new Date(req.body.endsAt).getTime();
    if (Number.isNaN(next)) return res.status(400).json({ message: 'The date is not valid.' });
    if (next <= now) return res.status(400).json({ message: 'The trial must end in the future. To stop a gym now, suspend it.' });
  }
  if (next > now + 2 * 366 * 86400000) return res.status(400).json({ message: 'A trial cannot run more than two years from today.' });

  tenant.trialEndsAt = new Date(next);
  tenant.expiryNotice = undefined; // the reminder sequence starts again for the new end date
  await tenant.save();

  const to = await ownerEmails(tenant);
  await Promise.all(to.map((email) => templated({
    to: email,
    subject: `${tenant.name}'s free trial now runs until ${fmt(next)}`,
    heading: 'Your free trial was extended',
    body: `${tenant.name}'s free trial now ends on ${fmt(next)}. Everything works as before until then.`,
    buttonText: 'Open FitzyClub',
    buttonUrl: gymLoginUrl(tenant, req),
  })));
  logAudit(req, 'EXTEND_TRIAL', { type: 'Tenant', id: tenant._id, metadata: { from: previous ? new Date(previous) : null, to: tenant.trialEndsAt, days: req.body.days ?? null } });
  res.json(tenant);
};

// The owners of a gym, for platform staff to help with sign-in problems.
exports.listOwners = async (req, res) => {
  const tenant = await Tenant.findOne(tenantByIdFilter(req));
  if (!tenant) return res.status(404).json({ message: 'Tenant not found' });
  const owners = await User.find({ tenantId: tenant._id, role: 'tenant-admin' }).select('name email phone isActive emailVerified lastLoginAt createdAt').sort({ createdAt: 1 }).lean();
  res.json(owners);
};

// An owner who cannot get into their email (so the reset link is no use) gets a temporary password from platform staff:
// shown once, every session of theirs ended, any sign-in lock lifted, and they are emailed that it happened.
exports.resetOwnerPassword = async (req, res) => {
  const tenant = await Tenant.findOne(tenantByIdFilter(req));
  if (!tenant) return res.status(404).json({ message: 'Tenant not found' });
  const owner = await User.findOne({ _id: req.params.userId, tenantId: tenant._id, role: 'tenant-admin' });
  if (!owner) return res.status(404).json({ message: 'Owner not found' });
  const password = require('../utils/tempPassword').generateTempPassword();
  owner.password = password; // hashed by the model's pre-save hook
  owner.passwordResetAt = new Date();
  await owner.save();
  await require('../utils/sessions').revokeActor('user', owner._id);
  await require('../utils/signInLock').liftLock('user', owner);
  const emailed = await require('../utils/credentialEmail')({
    to: owner.email, name: owner.name, gymName: tenant.name, usernameLabel: 'Email (your username)', username: owner.email, password,
    loginUrl: gymLoginUrl(tenant, req), reason: 'Our team gave you a temporary password after you asked for help signing in.',
  });
  logAudit(req, 'RESET_OWNER_PASSWORD', { type: 'User', id: owner._id, metadata: { tenantId: String(tenant._id), emailed } });
  // `emailConfirmed` lets the screen warn when the owner never confirmed their email: they cannot sign in until they do.
  // `emailed` says whether the new details also went to them by email (false: tell them the password yourself).
  res.json({ name: owner.name, email: owner.email, password, emailed, emailConfirmed: owner.emailVerified !== false });
};

exports.createTenantAdmin = async (req, res) => {
  const tenant = await Tenant.findOne(tenantByIdFilter(req));
  if (!tenant) return res.status(404).json({ message: 'Tenant not found' });

  const { name, email, phone, password } = req.body;
  const weak = require('../utils/passwordPolicy').passwordProblem(password, { name, email, phone });
  if (weak) return res.status(400).json({ message: weak });
  const tenantAdmin = await User.create({
    name, email, phone, password, role: 'tenant-admin', tenantId: tenant._id,
  });
  logAudit(req, 'CREATE_TENANT_ADMIN', { type: 'User', id: tenantAdmin._id, metadata: { tenantId: tenant._id } });
  res.status(201).json({ ...tenantAdmin.toObject(), password: undefined });
};
