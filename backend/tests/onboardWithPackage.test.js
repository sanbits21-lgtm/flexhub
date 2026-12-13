const mongoose = require('mongoose');
const { app, request, connect, disconnect, login, PASSWORD, uniq, auth } = require('./helpers');
const User = require('../models/User');
const Tenant = require('../models/Tenant');
const SubscriptionPackage = require('../models/SubscriptionPackage');

// The Onboard form picks a package from the list; the gym gets that package's limits and start, like an approval gives.

let token; let trialPkg; let paidPkg;
beforeAll(async () => {
  await connect();
  const email = `${uniq('super')}@example.com`;
  await User.create({ name: 'Super', email, phone: '9000000000', password: PASSWORD, role: 'super-admin' });
  token = await login(email);
  trialPkg = await SubscriptionPackage.create({ name: uniq('Trial'), price: 0, trialDays: 14, maxBranches: 2, maxMembers: 50 });
  paidPkg = await SubscriptionPackage.create({ name: uniq('Paid'), price: 999, billingMonths: 3, trialDays: 0, maxBranches: 5 });
}, 60000);
afterAll(disconnect);

const payload = (label, extra = {}) => {
  const slug = uniq(label);
  return { name: `${label} Gym`, slug, contactEmail: `${slug}@example.com`, admin: { name: 'Owner', email: `o-${slug}@example.com`, phone: '9000000066' }, ...extra };
};
const onboard = (body) => request(app).post('/api/tenants').set(auth(token)).send(body);
const days = (d) => Math.round((new Date(d) - Date.now()) / 86400000);

describe('onboarding with a package', () => {
  it('a package with a trial starts a trial with its limits', async () => {
    const res = await onboard(payload('T', { packageId: String(trialPkg._id) }));
    expect(res.status).toBe(201);
    const t = await Tenant.findById(res.body.tenant._id);
    expect(String(t.packageId)).toBe(String(trialPkg._id));
    expect(t.packageName).toBe(trialPkg.name);
    expect(t.billingPlan).toBe('trial');
    expect(days(t.trialEndsAt)).toBe(14);
    expect(t.planEndsAt).toBeUndefined();
    expect(t.maxBranches).toBe(2);
    expect(t.maxMembers).toBe(50);
  });

  it('a package with no trial is live now for one billing period, unlimited members when unset', async () => {
    const res = await onboard(payload('P', { packageId: String(paidPkg._id) }));
    expect(res.status).toBe(201);
    const t = await Tenant.findById(res.body.tenant._id);
    expect(t.billingPlan).toBe('basic');
    expect(t.trialEndsAt).toBeUndefined();
    expect(days(t.planEndsAt)).toBeGreaterThanOrEqual(89);
    expect(days(t.planEndsAt)).toBeLessThanOrEqual(92);
    expect(t.maxBranches).toBe(5);
    expect(t.maxMembers == null).toBe(true);
  });

  it('the package wins over a plan or branch limit typed alongside it', async () => {
    const res = await onboard(payload('W', { packageId: String(trialPkg._id), billingPlan: 'enterprise', maxBranches: 40 }));
    const t = await Tenant.findById(res.body.tenant._id);
    expect(t.billingPlan).toBe('trial');
    expect(t.maxBranches).toBe(2);
  });

  it('refuses a package that does not exist, or a malformed id, and creates nothing', async () => {
    const body = payload('Missing', { packageId: String(new mongoose.Types.ObjectId()) });
    expect((await onboard(body)).status).toBe(400);
    expect(await Tenant.findOne({ slug: body.slug })).toBeNull();
    expect(await User.findOne({ email: body.admin.email })).toBeNull();
    expect((await onboard(payload('Bad', { packageId: 'nope' }))).status).toBe(400);
  });

  it('the welcome email still goes to the owner, and they can sign in', async () => {
    const { outbox } = require('../utils/mailer');
    outbox.length = 0;
    const body = payload('Mail', { packageId: String(paidPkg._id) });
    const res = await onboard(body);
    expect(res.body.welcomeEmailSent).toBe(true);
    const pw = outbox.find((m) => m.to === body.admin.email).text.match(/temporary password (\S+)\./)[1];
    expect((await request(app).post('/api/auth/login').send({ email: body.admin.email, password: pw })).status).toBe(200);
  });

  it('without a package it works as before (plan and branches from the form)', async () => {
    const res = await onboard(payload('Plain', { billingPlan: 'pro', maxBranches: 3 }));
    expect(res.status).toBe(201);
    const t = await Tenant.findById(res.body.tenant._id);
    expect(t.billingPlan).toBe('pro');
    expect(t.maxBranches).toBe(3);
    expect(t.packageId).toBeUndefined();
  });
});
