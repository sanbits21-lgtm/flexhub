const { z } = require('zod');
const { checkPassword } = require('../utils/passwordPolicy');
const { isValidPhone, PHONE_MESSAGE } = require('../utils/phoneNumber');

// Centralized request-body validation. Controllers previously hand-checked whatever
// they happened to think of, so coverage was uneven and bad input surfaced as either a
// raw Mongo error or a 500. This runs before the controller and returns a single 400
// listing every offending field.
//
// It validates shape only — ownership/scoping checks (does this plan belong to my
// tenant?) stay in the controllers, where req.scope lives.
const validate = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body);
  if (!result.success) {
    const errors = result.error.issues.map((i) => ({
      field: i.path.join('.') || '(body)',
      message: i.message,
    }));
    return res.status(400).json({ message: `Invalid request: ${errors.map((e) => `${e.field} ${e.message}`).join('; ')}`, errors });
  }
  // Replaces the body with the parsed value so unknown keys are stripped — a client
  // can't smuggle extra fields into a controller that spreads req.body.
  req.body = { ...req.body, ...result.data };
  next();
};

// An id reaches this point either as a JSON string from the client or as a real
// Mongoose ObjectId stamped by enforceWriteScope (which runs first), so both shapes
// have to be accepted — comparing the stringified value covers each.
const isObjectIdLike = (v) => /^[0-9a-fA-F]{24}$/.test(String(v ?? ''));
const objectId = z.custom(isObjectIdLike, { message: 'must be a valid id' });
// Optional fields arrive as '' from HTML forms far more often than as undefined.
const optionalString = z.string().trim().optional().or(z.literal(''));
const optionalObjectId = z.union([z.literal(''), z.null(), objectId]).optional();
const optionalDate = z.union([z.string(), z.date()]).optional().nullable().or(z.literal(''));
// One ceiling for every rupee amount: a typo like 1000000000000000 must not reach the books.
const MAX_MONEY = 10_000_000;
const money = z.coerce.number().min(0, 'cannot be negative').max(MAX_MONEY, 'is too large');
const positiveMoney = money.refine((v) => v > 0, 'must be greater than zero');
// 10 to 15 digits, with an optional leading + and common separators (see utils/phoneNumber).
const phone = z.string().trim().refine(isValidPhone, PHONE_MESSAGE);
// For a number that may be left empty.
const optionalPhone = z.union([z.literal(''), phone]).optional().nullable();
// For EDITS only: shape-checked loosely here, because a number saved before the rule existed must not block an unrelated edit.
// The controller refuses a bad number only when it is a change (utils/phoneNumber phoneEditProblem).
const editPhone = z.string().trim().min(1, 'is required').max(30, 'is too long');
const optionalEditPhone = z.string().trim().max(30, 'is too long').optional().nullable();
const personName = z.string().trim().min(1, 'is required').max(100, 'is too long');
const yearsAgo = (n) => new Date(Date.now() - n * 365.25 * 86400000);
// A date of birth must be a real past date; a membership start must be near today
// (the server derives the end date from it, so 1999 or 2099 would silently misdate a plan).
const pastDate = optionalDate.refine((v) => {
  if (!v) return true;
  const d = new Date(v);
  return !Number.isNaN(d.getTime()) && d <= new Date() && d >= yearsAgo(120);
}, 'must be a real date of birth in the past');
const nearDate = optionalDate.refine((v) => {
  if (!v) return true;
  const d = new Date(v);
  return !Number.isNaN(d.getTime()) && d >= yearsAgo(1) && d <= new Date(Date.now() + 366 * 86400000);
}, 'must be within a year of today');

const PAYMENT_METHODS = ['cash', 'card', 'upi', 'netbanking', 'other'];
const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refunded'];
const MEMBERSHIP_STATUSES = ['active', 'expired', 'frozen', 'cancelled'];
const { DURATION_UNITS, CUSTOM_PERIODS } = require('../utils/planDuration');
const CLASS_SESSION_STATUSES = ['scheduled', 'cancelled', 'completed'];
const EXPENSE_CATEGORIES = ['salary-trainer', 'salary-manager', 'salary-other', 'maintenance', 'rent', 'utilities', 'equipment', 'marketing', 'other'];
const EXPENSE_METHODS = ['cash', 'upi', 'bank', 'cheque', 'other'];

// Adds the "too easy to guess" check to a schema that has a password. `pick` finds the object that
// holds password (and the person's name/email/phone) and `path` is where to report it.
const withPasswordPolicy = (schema, pick, path) => schema.superRefine((value, ctx) => {
  const who = pick(value) || {};
  if (who.password === undefined) return; // only where a password is optional (the schema says so); a required one already failed above
  const problem = checkPassword(who.password, { email: who.email, name: who.name ?? who.ownerName, phone: who.phone });
  if (problem) ctx.addIssue({ code: 'custom', path, message: problem });
});

const schemas = {
  forgotPassword: z.object({ email: z.string().trim().email('must be a valid email').max(120) }).strict(),
  forgotMemberPassword: z.object({ identifier: z.string().trim().min(1, 'is required').max(120) }).strict(),
  resetPassword: z.object({
    token: z.string().regex(/^[0-9a-f]{64}$/, 'is not valid'),
    password: z.string().min(8, 'must be at least 8 characters').max(72, 'must be 72 characters or fewer'),
  }).strict(),
  verifyEmail: z.object({ token: z.string().regex(/^[0-9a-f]{64}$/, 'is not valid') }).strict(),
  resendVerification: z.object({ email: z.string().trim().email('must be a valid email').max(120) }).strict(),
  signup: withPasswordPolicy(z.object({
    gymName: z.string().trim().min(2, 'must be at least 2 characters').max(60, 'is too long'),
    ownerName: personName,
    email: z.string().trim().email('must be a valid email').max(120),
    phone,
    password: z.string().min(8, 'must be at least 8 characters').max(72, 'must be 72 characters or fewer'),
    slug: z.string().trim().max(40).optional(),
    packageId: objectId.optional(),
    website: z.string().optional(),
    acceptTerms: z.boolean().optional(),
  }).strict(), (v) => v, ['password']),

  // Platform staff editing a gym. Every field optional; anything given must be sane (a negative
  // branch limit or an unknown plan used to be stored as typed). Blank/null clears a date or the member cap.
  tenantUpdate: z.object({
    name: z.string().trim().min(1, 'is required').max(100, 'is too long'),
    contactEmail: z.string().trim().email('must be a valid email').max(120),
    contactPhone: z.string().trim().max(30, 'is too long'),
    billingPlan: z.enum(['trial', 'basic', 'pro', 'enterprise']),
    billingStatus: z.enum(['active', 'past_due', 'suspended', 'cancelled']),
    maxBranches: z.coerce.number().int('must be a whole number').min(1, 'must be at least 1').max(100, 'is too large'),
    maxMembers: z.union([z.literal(''), z.null(), z.coerce.number().int('must be a whole number').min(0).max(100000, 'is too large')]),
    isActive: z.boolean(),
    slug: z.string().trim().max(40, 'is too long'),
    trialEndsAt: optionalDate.refine((v) => !v || (!Number.isNaN(new Date(v).getTime()) && new Date(v) >= yearsAgo(1) && new Date(v) <= new Date(Date.now() + 10 * 366 * 86400000)), 'must be a real date within the next 10 years'),
    planEndsAt: optionalDate.refine((v) => !v || (!Number.isNaN(new Date(v).getTime()) && new Date(v) >= yearsAgo(1) && new Date(v) <= new Date(Date.now() + 10 * 366 * 86400000)), 'must be a real date within the next 10 years'),
    packageId: z.union([z.literal(''), objectId]),
  }).partial(),

  tenantRenew: z.object({
    months: z.coerce.number().int('must be a whole number').min(1).max(60),
    amount: money,
  }).partial(),

  // A subscription package (super-admin). `maxMembers: null` means unlimited.
  packageSave: z.object({
    name: z.string().trim().min(2, 'must be at least 2 characters').max(40, 'is too long'),
    description: z.string().trim().max(200, 'is too long'),
    price: money,
    billingMonths: z.coerce.number().int('must be a whole number').min(1).max(60),
    trialDays: z.coerce.number().int('must be a whole number').min(0).max(365),
    maxBranches: z.coerce.number().int('must be a whole number').min(1).max(100),
    maxMembers: z.coerce.number().int('must be a whole number').min(1).max(100000).nullable(),
    highlights: z.array(z.string().trim().min(1).max(80, 'is too long')).max(10, 'can have at most 10 lines'),
    isFeatured: z.boolean(),
    isActive: z.boolean(),
    sortOrder: z.coerce.number().int().min(0).max(1000),
  }).partial().strict(),

  login: z.object({
    email: z.string().email('must be a valid email'),
    password: z.string().min(1, 'is required'),
  }),

  memberCreate: z.object({
    name: personName,
    phone,
    email: z.string().email('must be a valid email').max(120).optional().or(z.literal('')),
    branchId: objectId,
    membershipPlanId: optionalObjectId,
    membershipStart: nearDate,
    assignedTrainerId: optionalObjectId,
    gender: z.enum(['male', 'female', 'other', 'prefer_not_say']).optional().or(z.literal('')),
    dob: pastDate,
    emergencyContact: z.object({ phone: optionalPhone }).passthrough().optional().nullable(),
  }).passthrough(),

  memberUpdate: z.object({
    name: personName.optional(),
    phone: editPhone.optional(),
    email: z.string().email('must be a valid email').max(120).optional().or(z.literal('')),
    dob: pastDate,
    emergencyContact: z.object({ phone: optionalEditPhone }).passthrough().optional().nullable(),
    membershipPlanId: optionalObjectId,
    membershipStatus: z.enum(MEMBERSHIP_STATUSES).optional(),
    assignedTrainerId: optionalObjectId,
    isActive: z.boolean().optional(),
    whatsappOptOut: z.boolean().optional(),
    whatsappMarketingOptIn: z.boolean().optional(),
  }).passthrough(),

  memberRenew: z.object({
    membershipPlanId: optionalObjectId,
    amount: money.optional(),
    method: z.enum(PAYMENT_METHODS).optional(),
  }).passthrough(),

  paymentCreate: z.object({
    memberId: objectId,
    membershipPlanId: optionalObjectId,
    amount: positiveMoney,
    method: z.enum(PAYMENT_METHODS).optional(),
    status: z.enum(PAYMENT_STATUSES).optional(),
  }).passthrough(),

  paymentUpdate: z.object({
    status: z.enum(PAYMENT_STATUSES),
    gatewayRef: optionalString,
  }).passthrough(),

  // The length itself (a custom one needs a count and a period, within limits) is checked in the controller, which also knows the
  // plan's current values when only some are sent.
  planCreate: z.object({
    name: z.string().trim().min(1, 'is required'),
    durationUnit: z.enum(DURATION_UNITS),
    durationCount: z.coerce.number().optional(),
    durationPeriod: z.enum(CUSTOM_PERIODS).optional(),
    price: money,
  }).passthrough(),

  planUpdate: z.object({
    name: z.string().trim().min(1, 'is required').optional(),
    durationUnit: z.enum(DURATION_UNITS).optional(),
    durationCount: z.coerce.number().optional(),
    durationPeriod: z.enum(CUSTOM_PERIODS).optional(),
    price: money.optional(),
  }).passthrough(),

  tenantCreate: withPasswordPolicy(z.object({
    name: z.string().trim().min(1, 'is required'),
    slug: z.string().trim().min(1, 'is required'),
    contactEmail: z.string().email('must be a valid email'),
    contactPhone: optionalPhone,
    maxBranches: z.coerce.number().int().min(1).optional(),
    packageId: objectId.optional(),
    admin: z.object({
      name: z.string().trim().min(1, 'is required'),
      email: z.string().email('must be a valid email'),
      phone,
      // The Onboard form sends none: the server makes a random one and emails it.
      // Scripts may still pass one; then nothing is emailed.
      password: z.string().min(8, 'must be at least 8 characters').optional(),
    }),
  }).passthrough(), (v) => v.admin, ['admin', 'password']),

  staffCreate: withPasswordPolicy(z.object({
    name: personName,
    email: z.string().email('must be a valid email').max(120),
    phone,
    password: z.string().min(8, 'must be at least 8 characters').max(72, 'is too long'),
    role: z.enum(['branch-manager', 'trainer']).optional(),
    branchId: optionalObjectId,
    salary: z.coerce.number().min(0).optional().nullable(),
  }).passthrough(), (v) => v, ['password']),

  equipmentCreate: z.object({
    name: z.string().trim().min(1, 'is required'),
    status: z.enum(['operational', 'under_maintenance', 'retired']).optional(),
  }).passthrough(),

  // A malformed UPI ID makes every payment QR useless, so refuse it here rather than at the counter.
  tenantSettingsUpdate: z.object({
    upiId: z.string().trim().regex(/^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/, 'must look like name@bank').optional().or(z.literal('')),
    upiPaymentLink: z.string().trim().max(500).regex(/^https:\/\/[^\s"'<>]+$/i, 'must be an https:// link').optional().or(z.literal('')),
  }).passthrough(),

  // Only the phone is checked here; the controllers own the rest of these bodies.
  branchWrite: z.object({ phone: optionalPhone }).passthrough(),
  branchUpdate: z.object({ phone: optionalEditPhone }).passthrough(),
  managerCreate: z.object({ phone }).passthrough(),
  platformAdminCreate: z.object({ phone }).passthrough(),
  platformAdminUpdate: z.object({ phone: editPhone.optional() }).passthrough(),

  staffUpdate: z.object({
    phone: editPhone.optional(),
    salary: z.coerce.number().min(0, 'cannot be negative').max(MAX_MONEY, 'is too large').optional().nullable(),
  }).passthrough(),

  classTypeCreate: z.object({
    name: z.string().trim().min(1, 'is required'),
    description: optionalString,
    durationMinutes: z.coerce.number().int().min(1, 'must be at least 1 minute'),
    defaultCapacity: z.coerce.number().int().min(1, 'must be at least 1'),
    branchId: optionalObjectId,
  }).passthrough(),

  classSessionCreate: z.object({
    classTypeId: objectId,
    trainerId: optionalObjectId,
    startAt: z.union([z.string(), z.date()]),
    endAt: z.union([z.string(), z.date()]),
    capacity: z.coerce.number().int().min(1).optional().nullable(),
    notes: optionalString,
    room: z.string().trim().max(40).optional(),
  }).passthrough(),

  classSessionUpdate: z.object({
    trainerId: optionalObjectId,
    startAt: z.union([z.string(), z.date()]).optional(),
    endAt: z.union([z.string(), z.date()]).optional(),
    capacity: z.coerce.number().int().min(1).optional().nullable(),
    notes: optionalString,
    room: z.string().trim().max(40).optional(),
    status: z.enum(CLASS_SESSION_STATUSES).optional(),
  }).passthrough(),

  classSessionBatch: z.object({
    classTypeId: objectId,
    trainerId: optionalObjectId,
    startDate: z.string().min(1, 'is required'),
    endDate: z.string().min(1, 'is required'),
    daysOfWeek: z.array(z.coerce.number().int().min(0).max(6)).min(1, 'select at least one day'),
    startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be HH:mm'),
    durationMinutes: z.coerce.number().int().min(1).optional(),
    capacity: z.coerce.number().int().min(1).optional().nullable(),
  }).passthrough(),

  bookingCreate: z.object({
    classSessionId: objectId,
    memberId: objectId,
  }).passthrough(),

  // ---- expenses, payroll, notices ----
  expenseCreate: z.object({
    category: z.enum(EXPENSE_CATEGORIES),
    amount: positiveMoney,
    date: z.union([z.string().min(1, 'is required'), z.date()]),
    branchId: optionalObjectId,
    equipmentId: optionalObjectId,
    paidTo: z.string().trim().max(100).optional().or(z.literal('')),
    method: z.enum(EXPENSE_METHODS).optional(),
    note: z.string().trim().max(300).optional().or(z.literal('')),
  }).passthrough(),

  expenseUpdate: z.object({
    category: z.enum(EXPENSE_CATEGORIES).optional(),
    amount: positiveMoney.optional(),
    date: z.union([z.string().min(1), z.date()]).optional(),
    paidTo: z.string().trim().max(100).optional().or(z.literal('')),
    method: z.enum(EXPENSE_METHODS).optional(),
    note: z.string().trim().max(300).optional().or(z.literal('')),
  }).passthrough(),

  equipmentService: z.object({
    servicedAt: z.union([z.string(), z.date()]).optional().or(z.literal('')),
    cost: money.optional().or(z.literal('')),
    vendor: z.string().trim().max(100).optional().or(z.literal('')),
    nextServiceDue: z.union([z.string(), z.date()]).optional().nullable().or(z.literal('')),
    note: z.string().trim().max(300).optional().or(z.literal('')),
  }).passthrough(),

  payeeWrite: z.object({
    name: personName,
    roleLabel: z.string().trim().max(60).optional().or(z.literal('')),
    branchId: optionalObjectId,
    monthlySalary: money.optional(),
    isActive: z.boolean().optional(),
  }).passthrough(),

  payrollRun: z.object({
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'must look like 2026-11'),
    lines: z.array(z.object({
      kind: z.enum(['staff', 'payee']),
      id: objectId,
      bonus: money.optional().or(z.literal('')),
      deduction: money.optional().or(z.literal('')),
      date: z.union([z.string(), z.date()]).optional().or(z.literal('')),
      method: z.enum(EXPENSE_METHODS).optional(),
      note: z.string().trim().max(300).optional().or(z.literal('')),
    })).min(1, 'choose at least one person').max(200),
  }).passthrough(),

  announcementCreate: z.object({
    title: z.string().trim().min(1, 'is required').max(80, 'is too long (80 at most)'),
    body: z.string().trim().min(1, 'is required').max(1000, 'is too long (1000 at most)'),
    kind: z.enum(['news', 'offer', 'notice']).optional(),
    branchIds: z.array(objectId).max(100).optional(),
    audience: z.object({
      type: z.enum(['everyone', 'active', 'expiring', 'expired', 'plan']),
      days: z.coerce.number().int().min(1).max(60).optional(),
      planId: optionalObjectId,
    }).optional(),
    startsAt: z.union([z.string(), z.date()]).optional().or(z.literal('')),
    expiresAt: z.union([z.string(), z.date()]).optional().nullable().or(z.literal('')),
    link: z.string().trim().max(300).regex(/^https:\/\/[^\s"'<>]+$/i, 'must be an https:// link').optional().or(z.literal('')),
  }).passthrough(),

  announcementUpdate: z.object({
    title: z.string().trim().min(1).max(80).optional(),
    body: z.string().trim().min(1).max(1000).optional(),
    kind: z.enum(['news', 'offer', 'notice']).optional(),
    expiresAt: z.union([z.string(), z.date()]).optional().nullable().or(z.literal('')),
    link: z.string().trim().max(300).regex(/^https:\/\/[^\s"'<>]+$/i, 'must be an https:// link').optional().or(z.literal('')),
  }).passthrough(),

  // Extend a free trial by a number of days, or set the day it ends. Exactly one of the two.
  tenantExtendTrial: z.object({
    days: z.coerce.number().int('must be a whole number').min(1, 'must be at least 1').max(365, 'must be 365 or fewer').optional(),
    endsAt: z.string().trim().min(1).optional(),
  }).passthrough().refine((v) => (v.days === undefined) !== (v.endsAt === undefined), { message: 'give either days or endsAt, not both and not neither', path: ['days'] }),

  billingOrder: z.object({
    packageId: objectId,
    periods: z.coerce.number().int().min(1).max(12).optional(),
  }).passthrough(),

  billingSubmit: z.object({
    utr: z.string().trim().regex(/^\d{12}$/, 'must be the 12-digit transaction number from your payment app (UTR / reference number)'),
    image: z.string().max(7_000_000).optional(),
  }).passthrough(),

  // A member's UPI payment for their next period. The amount is never taken from the client.
  renewalSubmit: z.object({
    membershipPlanId: objectId,
    utr: z.string().trim().regex(/^\d{12}$/, 'must be the 12-digit transaction number from your payment app (UTR / reference number)'),
  }),

  billingApprove: z.object({
    received: z.coerce.number().positive('must be the amount that reached the bank').max(MAX_MONEY),
  }).passthrough(),

  billingReject: z.object({
    reason: z.string().trim().min(3, 'is required').max(200, 'is too long'),
  }).passthrough(),

  audiencePreview: z.object({
    branchIds: z.array(objectId).max(100).optional(),
    audience: z.object({
      type: z.enum(['everyone', 'active', 'expiring', 'expired', 'plan']),
      days: z.coerce.number().int().min(1).max(60).optional(),
      planId: optionalObjectId,
    }).optional(),
  }).passthrough(),

  reminderSettings: z.object({
    enabled: z.boolean(),
    daysBefore: z.array(z.coerce.number().int().min(1).max(60)).min(1).max(4).optional(),
    expiringText: z.string().trim().max(300).optional().or(z.literal('')),
    expiredText: z.string().trim().max(300).optional().or(z.literal('')),
  }).passthrough(),
};

module.exports = { validate, schemas, z, MAX_MONEY };
