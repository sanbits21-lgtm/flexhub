const { app, request, connect, disconnect, seedTenant, createMember, auth, uniq } = require('./helpers');
const MembershipPlan = require('../models/MembershipPlan');
const Tenant = require('../models/Tenant');
const Member = require('../models/Member');

// A gym can make plans of any length, next to the four ready-made ones.

let t; let other;
const plansUrl = '/api/membership-plans';
const make = (body, token = () => t.adminToken) => request(app).post(plansUrl).set(auth(token())).send({ price: 999, ...body });
const days = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
const enroll = async (planId, extra = {}) => {
  const res = await request(app).post('/api/members').set(auth(t.managerToken)).send({
    name: 'Custom Plan Member', phone: `96${String(Math.random()).slice(2, 10)}`, branchId: t.branch._id.toString(), membershipPlanId: planId, ...extra,
  });
  if (res.status !== 201) throw new Error(`enroll failed: ${res.status} ${JSON.stringify(res.body)}`);
  return Member.findById(res.body._id);
};

beforeAll(async () => {
  await connect();
  t = await seedTenant('custplan');
  other = await seedTenant('custplan-other');
}, 90000);
afterAll(disconnect);

describe('creating plans', () => {
  it('still creates the four ready-made lengths, with no count or period stored', async () => {
    for (const durationUnit of ['monthly', 'quarterly', 'half_yearly', 'yearly']) {
      const res = await make({ name: uniq(durationUnit), durationUnit });
      expect(res.status).toBe(201);
      expect(res.body.durationUnit).toBe(durationUnit);
      expect(res.body.durationCount).toBeUndefined();
      expect(res.body.durationPeriod).toBeUndefined();
    }
  });

  it('ignores a stray count or period sent with a ready-made length', async () => {
    const res = await make({ name: uniq('stray'), durationUnit: 'monthly', durationCount: 9, durationPeriod: 'days' });
    expect(res.status).toBe(201);
    expect(res.body.durationCount).toBeUndefined();
    expect(res.body.durationPeriod).toBeUndefined();
  });

  it('creates a custom plan in days, weeks or months', async () => {
    for (const [durationCount, durationPeriod] of [[7, 'days'], [6, 'weeks'], [18, 'months'], [1, 'days'], [3650, 'days'], [120, 'months']]) {
      const res = await make({ name: uniq('c'), durationUnit: 'custom', durationCount, durationPeriod });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ durationUnit: 'custom', durationCount, durationPeriod });
    }
  });

  it('accepts the count as text, as a form sends it', async () => {
    const res = await make({ name: uniq('text'), durationUnit: 'custom', durationCount: '45', durationPeriod: 'days' });
    expect(res.status).toBe(201);
    expect(res.body.durationCount).toBe(45);
  });

  it('refuses a custom plan with a missing or bad length, and creates nothing', async () => {
    const before = await MembershipPlan.countDocuments({ tenantId: t.tenant._id });
    const bad = [
      { durationUnit: 'custom' },
      { durationUnit: 'custom', durationCount: 5 },
      { durationUnit: 'custom', durationPeriod: 'days' },
      { durationUnit: 'custom', durationCount: 0, durationPeriod: 'days' },
      { durationUnit: 'custom', durationCount: -2, durationPeriod: 'weeks' },
      { durationUnit: 'custom', durationCount: 1.5, durationPeriod: 'months' },
      { durationUnit: 'custom', durationCount: 'many', durationPeriod: 'days' },
      { durationUnit: 'custom', durationCount: 3651, durationPeriod: 'days' },
      { durationUnit: 'custom', durationCount: 521, durationPeriod: 'weeks' },
      { durationUnit: 'custom', durationCount: 121, durationPeriod: 'months' },
      { durationUnit: 'custom', durationCount: 5, durationPeriod: 'years' },
      { durationUnit: 'weekly' },
      {},
    ];
    for (const b of bad) {
      const res = await make({ name: uniq('bad'), ...b });
      expect(res.status).toBe(400);
      expect(res.body.message).toBeTruthy();
    }
    expect(await MembershipPlan.countDocuments({ tenantId: t.tenant._id })).toBe(before);
  });

  it('still requires a name and a price', async () => {
    expect((await make({ name: '', durationUnit: 'monthly' })).status).toBe(400);
    expect((await request(app).post(plansUrl).set(auth(t.adminToken)).send({ name: 'No price', durationUnit: 'monthly' })).status).toBe(400);
    expect((await make({ name: uniq('neg'), durationUnit: 'monthly', price: -5 })).status).toBe(400);
  });

  it('only the owner creates plans; a branch manager cannot, and nobody signed out can', async () => {
    expect((await make({ name: uniq('m'), durationUnit: 'custom', durationCount: 5, durationPeriod: 'days' }, () => t.managerToken)).status).toBe(403);
    expect((await request(app).post(plansUrl).send({ name: 'x', durationUnit: 'monthly', price: 1 })).status).toBe(401);
  });
});

describe('seeing plans', () => {
  it('the branch manager sees a custom plan with its length', async () => {
    const created = await make({ name: uniq('seen'), durationUnit: 'custom', durationCount: 10, durationPeriod: 'days' });
    const list = await request(app).get(plansUrl).set(auth(t.managerToken));
    const found = (list.body.data || list.body).find((p) => p._id === created.body._id);
    expect(found).toMatchObject({ durationUnit: 'custom', durationCount: 10, durationPeriod: 'days' });
  });
  it("another gym never sees it", async () => {
    const created = await make({ name: uniq('private'), durationUnit: 'custom', durationCount: 10, durationPeriod: 'days' });
    const list = await request(app).get(plansUrl).set(auth(other.adminToken));
    expect((list.body.data || list.body).some((p) => p._id === created.body._id)).toBe(false);
  });
});

describe('editing plans', () => {
  let plan;
  beforeEach(async () => { plan = (await make({ name: uniq('edit'), durationUnit: 'custom', durationCount: 30, durationPeriod: 'days' })).body; });
  const edit = (id, body, token = () => t.adminToken) => request(app).put(`${plansUrl}/${id}`).set(auth(token())).send(body);

  it('changes the count or the period of a custom plan, sending only that', async () => {
    expect((await edit(plan._id, { durationCount: 45 })).body).toMatchObject({ durationUnit: 'custom', durationCount: 45, durationPeriod: 'days' });
    expect((await edit(plan._id, { durationPeriod: 'weeks' })).body).toMatchObject({ durationCount: 45, durationPeriod: 'weeks' });
  });

  it('a change that has nothing to do with length leaves the length alone', async () => {
    const res = await edit(plan._id, { isActive: false });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ durationUnit: 'custom', durationCount: 30, durationPeriod: 'days', isActive: false });
    expect((await edit(plan._id, { name: 'Renamed', price: 1500 })).body).toMatchObject({ name: 'Renamed', price: 1500, durationCount: 30 });
  });

  it('moving to a ready-made length clears the custom one, and back again works', async () => {
    const toMonthly = await edit(plan._id, { durationUnit: 'monthly' });
    expect(toMonthly.body.durationUnit).toBe('monthly');
    const stored = await MembershipPlan.findById(plan._id).lean();
    expect(stored.durationCount).toBeUndefined();
    expect(stored.durationPeriod).toBeUndefined();
    const back = await edit(plan._id, { durationUnit: 'custom', durationCount: 12, durationPeriod: 'weeks' });
    expect(back.body).toMatchObject({ durationUnit: 'custom', durationCount: 12, durationPeriod: 'weeks' });
  });

  it('moving a ready-made plan to custom needs the count and period', async () => {
    const monthly = (await make({ name: uniq('mo'), durationUnit: 'monthly' })).body;
    expect((await edit(monthly._id, { durationUnit: 'custom' })).status).toBe(400);
    expect((await edit(monthly._id, { durationUnit: 'custom', durationCount: 20, durationPeriod: 'days' })).body).toMatchObject({ durationUnit: 'custom', durationCount: 20 });
  });

  it('refuses a bad length and leaves the plan as it was', async () => {
    for (const body of [{ durationCount: 0 }, { durationCount: 4000, durationPeriod: 'days' }, { durationUnit: 'weekly' }, { durationPeriod: 'years' }, { durationCount: 1.5 }]) {
      const res = await edit(plan._id, body);
      expect(res.status).toBe(400);
    }
    expect(await MembershipPlan.findById(plan._id).lean()).toMatchObject({ durationUnit: 'custom', durationCount: 30, durationPeriod: 'days' });
  });

  it('a manager cannot edit, another gym cannot edit, a missing plan is 404', async () => {
    expect((await edit(plan._id, { durationCount: 5 }, () => t.managerToken)).status).toBe(403);
    expect((await edit(plan._id, { durationCount: 5 }, () => other.adminToken)).status).toBe(404);
    expect((await edit('64b000000000000000000000', { durationCount: 5 })).status).toBe(404);
    expect((await MembershipPlan.findById(plan._id)).durationCount).toBe(30);
  });

  it('can be deactivated like any plan', async () => {
    expect((await request(app).delete(`${plansUrl}/${plan._id}`).set(auth(t.adminToken))).status).toBe(200);
    expect((await MembershipPlan.findById(plan._id)).isActive).toBe(false);
  });
});

describe('members on a custom plan', () => {
  const plan = async (durationCount, durationPeriod) => (await make({ name: uniq('mem'), durationUnit: 'custom', durationCount, durationPeriod })).body;

  it('a new member gets the end date the length says', async () => {
    for (const [count, period, expected] of [[7, 'days', 7], [2, 'weeks', 14], [45, 'days', 45]]) {
      const p = await plan(count, period);
      const m = await enroll(p._id);
      expect(days(m.membershipStart, m.membershipEnd)).toBe(expected);
    }
    const months = await enroll((await plan(18, 'months'))._id, { membershipStart: '2026-01-15' });
    expect(new Date(months.membershipEnd).getFullYear()).toBe(2027);
    expect(new Date(months.membershipEnd).getMonth()).toBe(6); // July
  });

  it('renewing extends by the length, from the old end when still running', async () => {
    const p = await plan(10, 'days');
    const m = await enroll(p._id);
    const oldEnd = new Date(m.membershipEnd);
    const res = await request(app).post(`/api/members/${m._id}/renew`).set(auth(t.managerToken)).send({});
    expect(res.status).toBe(200);
    expect(days(oldEnd, (await Member.findById(m._id)).membershipEnd)).toBe(10);
  });

  it('switching a member to a custom plan on edit recomputes the end', async () => {
    const monthly = (await make({ name: uniq('m'), durationUnit: 'monthly' })).body;
    const m = await enroll(monthly._id);
    const p = await plan(3, 'weeks');
    const res = await request(app).put(`/api/members/${m._id}`).set(auth(t.managerToken)).send({ membershipPlanId: p._id });
    expect(res.status).toBe(200);
    const after = await Member.findById(m._id);
    expect(days(after.membershipStart, after.membershipEnd)).toBe(21);
  });

  it('editing a plan afterwards does not move the end dates of members already on it', async () => {
    const p = await plan(10, 'days');
    const m = await enroll(p._id);
    const end = new Date(m.membershipEnd).getTime();
    await request(app).put(`${plansUrl}/${p._id}`).set(auth(t.adminToken)).send({ durationCount: 90 });
    expect(new Date((await Member.findById(m._id)).membershipEnd).getTime()).toBe(end);
    const fresh = await enroll(p._id);
    expect(days(fresh.membershipStart, fresh.membershipEnd)).toBe(90); // new members get the new length
  });

  it('a ready-made plan still gives the calendar-month end it always did', async () => {
    const q = (await make({ name: uniq('q'), durationUnit: 'quarterly' })).body;
    const m = await enroll(q._id, { membershipStart: '2026-01-31' });
    expect(new Date(m.membershipEnd).getMonth()).toBe(3); // April, clamped to the 30th
    expect(new Date(m.membershipEnd).getDate()).toBe(30);
  });

  it('an imported member on a custom plan gets the right end too', async () => {
    const p = await plan(14, 'days');
    const res = await request(app).post('/api/members/bulk').set(auth(t.managerToken)).send({
      branchId: t.branch._id.toString(), recordPayments: false,
      members: [{ name: 'Imported Custom', phone: `95${String(Math.random()).slice(2, 10)}`, membershipPlanId: p._id }],
    });
    expect([200, 201]).toContain(res.status);
    const m = await Member.findOne({ name: 'Imported Custom', tenantId: t.tenant._id });
    expect(days(m.membershipStart, m.membershipEnd)).toBe(14);
  });
});

describe('the member app renewal screen', () => {
  it('lists a custom plan with its length and the date renewing would reach', async () => {
    await Tenant.updateOne({ _id: t.tenant._id }, { $set: { upiId: 'custom@okbank', 'features.features:memberRenewal': true, 'features.features:upiPayments': true } });
    const plan = (await make({ name: uniq('app'), durationUnit: 'custom', durationCount: 20, durationPeriod: 'days' })).body;
    const member = await enroll(plan._id);
    const access = await request(app).post(`/api/members/${member._id}/app-access`).set(auth(t.managerToken));
    const login = await request(app).post('/api/member-auth/login').send({ identifier: access.body.memberCode, password: access.body.password });
    const res = await request(app).get('/api/member-app/renewal').set(auth(login.body.token));
    expect(res.status).toBe(200);
    const row = res.body.plans.find((p) => p._id === plan._id);
    expect(row).toMatchObject({ durationUnit: 'custom', durationCount: 20, durationPeriod: 'days', current: true });
    expect(days(member.membershipEnd, row.newEnd)).toBe(20); // renewing early extends from the current end
  });
});

describe('the list of lengths the apps offer', () => {
  it('comes from the server for the owner and the manager, and not for the signed-out', async () => {
    for (const token of [t.adminToken, t.managerToken]) {
      const res = await request(app).get('/api/membership-plans/durations').set(auth(token));
      expect(res.status).toBe(200);
      expect(res.body.standard.map((o) => o.value)).toEqual(['monthly', 'quarterly', 'half_yearly', 'yearly']);
      expect(res.body.standard.map((o) => o.months)).toEqual([1, 3, 6, 12]);
      expect(res.body.customPeriods).toEqual([
        { value: 'days', label: 'Days', max: 3650 }, { value: 'weeks', label: 'Weeks', max: 520 }, { value: 'months', label: 'Months', max: 120 },
      ]);
    }
    expect((await request(app).get('/api/membership-plans/durations')).status).toBe(401);
  });
});
