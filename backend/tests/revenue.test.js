// Money collected by day, week and month.
const { app, request, connect, disconnect, seedTenant, createMember, auth } = require('./helpers');
const Branch = require('../models/Branch');
const Tenant = require('../models/Tenant');
const MemberPayment = require('../models/MemberPayment');
const { periods, keyOf, calendar } = require('../controllers/revenueController').__test;

let A; let B; let north; let me; let northie; let n = 0;
const pay = (gym, member, branch, amount, paidAt, extra = {}) => {
  n += 1;
  return MemberPayment.create({ tenantId: gym.tenant._id, branchId: branch._id, memberId: member._id, amount, method: 'cash', status: 'paid', paidAt: paidAt && new Date(paidAt), invoiceNumber: `REV-${Date.now()}-${n}`, ...extra });
};
const revenue = (token, query = '') => request(app).get(`/api/dashboard/revenue${query}`).set(auth(token));
const amounts = (body) => Object.fromEntries(body.days.filter((d) => d.amount).map((d) => [d.date, d.amount]));

beforeAll(async () => {
  await connect();
  A = await seedTenant('rev');
  B = await seedTenant('rev-other');
  north = await Branch.create({ tenantId: A.tenant._id, name: 'rev North' });
  me = await createMember(A.adminToken, { branchId: A.branch._id.toString(), planId: A.plan._id.toString(), name: 'Payer', phone: '9670000001' });
  northie = await createMember(A.adminToken, { branchId: north._id.toString(), planId: A.plan._id.toString(), name: 'North Payer', phone: '9670000002' });
  await MemberPayment.deleteMany({});
  // India is five and a half hours ahead: 19:00 UTC on 31 May is already 1 June there.
  await pay(A, me, A.branch, 100, '2025-05-31T19:00:00Z');
  await pay(A, me, A.branch, 200, '2025-05-31T17:00:00Z'); // still 31 May
  await pay(A, me, A.branch, 300, '2025-06-02T06:00:00Z', { method: 'upi' }); // Monday
  await pay(A, northie, north, 400, '2025-06-08T06:00:00Z'); // Sunday
  await pay(A, me, A.branch, 500, '2025-06-09T06:00:00Z'); // the next Monday
  await pay(A, me, A.branch, 600, '2025-06-30T06:00:00Z');
  await pay(A, me, A.branch, 999, '2025-06-10T06:00:00Z', { status: 'pending' });
  await pay(A, me, A.branch, 999, null, { status: 'refunded' });
  const other = await createMember(B.adminToken, { branchId: B.branch._id.toString(), planId: B.plan._id.toString(), name: 'Elsewhere', phone: '9670000003' });
  await pay(B, other, B.branch, 7777, '2025-06-02T06:00:00Z');
}, 120000);
afterAll(disconnect);

describe('periods', () => {
  const p = (view, date) => Object.fromEntries(Object.entries(periods(view, calendar(date))).map(([k, v]) => [k, keyOf(v)]));
  it('are a day, a week from Monday, and a calendar month, each with the one before', () => {
    expect(p('day', '2025-03-01')).toEqual({ first: '2025-03-01', after: '2025-03-02', prevFirst: '2025-02-28' });
    expect(p('week', '2025-06-08')).toEqual({ first: '2025-06-02', after: '2025-06-09', prevFirst: '2025-05-26' }); // a Sunday ends its week
    expect(p('week', '2025-06-09')).toEqual({ first: '2025-06-09', after: '2025-06-16', prevFirst: '2025-06-02' });
    expect(p('month', '2025-01-31')).toEqual({ first: '2025-01-01', after: '2025-02-01', prevFirst: '2024-12-01' });
    expect(p('month', '2024-02-10')).toMatchObject({ first: '2024-02-01', after: '2024-03-01' });
  });
});

describe('a month', () => {
  it('is the default view, with every day of it listed and cut at midnight in India', async () => {
    const res = await revenue(A.adminToken, '?date=2025-06-15');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ view: 'month', from: '2025-06-01', to: '2025-06-30', timezone: 'Asia/Kolkata', total: 1900, count: 5 });
    expect(res.body.days).toHaveLength(30);
    expect(amounts(res.body)).toEqual({ '2025-06-01': 100, '2025-06-02': 300, '2025-06-08': 400, '2025-06-09': 500, '2025-06-30': 600 });
    expect(res.body.previousTotal).toBe(200);
    expect(res.body.changePct).toBe(850);
    expect(res.body.byMethod).toEqual([{ method: 'cash', amount: 1600, count: 4 }, { method: 'upi', amount: 300, count: 1 }]);
    expect(res.body.payments).toBeUndefined();
  });

  it('with no date is the current one, marking the days still to come and comparing like with like', async () => {
    const now = new Date();
    await pay(A, me, A.branch, 50, now.toISOString());
    const res = (await revenue(A.adminToken)).body;
    expect(res.date).toBe(res.today);
    expect(res.total).toBeGreaterThanOrEqual(50);
    expect(res.days.find((d) => d.date === res.today)).toMatchObject({ future: false });
    expect(res.days.filter((d) => d.date > res.today).every((d) => d.future && d.amount === 0)).toBe(true);
  });
});

describe('a week and a day', () => {
  it('gives Monday to Sunday against the week before', async () => {
    const res = (await revenue(A.adminToken, '?view=week&date=2025-06-05')).body;
    expect(res).toMatchObject({ from: '2025-06-02', to: '2025-06-08', total: 700, previousTotal: 300 });
    expect(res.days).toHaveLength(7);
  });

  it('gives one day with its payments', async () => {
    const res = (await revenue(A.adminToken, '?view=day&date=2025-06-02')).body;
    expect(res).toMatchObject({ total: 300, count: 1, previousTotal: 100, changePct: 200 });
    expect(res.payments).toEqual([expect.objectContaining({ amount: 300, method: 'upi', member: expect.objectContaining({ name: 'Payer' }) })]);
  });

  it('shows an empty day as nothing, with nothing to compare', async () => {
    const res = (await revenue(A.adminToken, '?view=day&date=2025-07-15')).body;
    expect(res).toMatchObject({ total: 0, count: 0, changePct: null, payments: [] });
  });

  it('makes no comparison for a period that has not begun', async () => {
    const res = (await revenue(A.adminToken, '?view=month&date=2099-01-01')).body;
    expect(res).toMatchObject({ total: 0, changePct: null, previousTotal: 0 });
  });

  it('cuts days in the branch\'s own zone when one branch is shown', async () => {
    await Branch.updateOne({ _id: A.branch._id }, { timezone: 'UTC' });
    try {
      const res = (await revenue(A.adminToken, `?date=2025-06-15&branchId=${A.branch._id}`)).body;
      expect(res.timezone).toBe('UTC');
      expect(amounts(res)['2025-06-01']).toBeUndefined(); // 31 May in UTC
    } finally { await Branch.updateOne({ _id: A.branch._id }, { timezone: 'Asia/Kolkata' }); }
  });
});

describe('who sees what', () => {
  it('narrows to a branch for the owner, and keeps a manager to their own', async () => {
    expect((await revenue(A.adminToken, `?date=2025-06-15&branchId=${north._id}`)).body.total).toBe(400);
    expect((await revenue(A.managerToken, '?date=2025-06-15')).body.total).toBe(1500);
    expect((await revenue(A.managerToken, `?date=2025-06-15&branchId=${north._id}`)).body.total).toBe(1500);
  });

  it('never counts another gym\'s money', async () => {
    expect((await revenue(B.adminToken, '?date=2025-06-15')).body.total).toBe(7777);
    expect((await revenue(B.adminToken, `?date=2025-06-15&branchId=${north._id}`)).body.total).toBe(0);
  });

  it('is not for trainers or the signed-out', async () => {
    expect((await revenue(A.trainerToken)).status).toBe(403);
    expect((await request(app).get('/api/dashboard/revenue')).status).toBe(401);
  });

  it('refuses nonsense', async () => {
    for (const bad of ['?view=year', '?date=June', '?date=2025-13-01', '?date=2025-02-30', '?date[$gt]=1', '?branchId=abc', '?view[$ne]=day']) {
      expect((await revenue(A.adminToken, bad)).status).toBe(400);
    }
  });

  it('does not depend on a switch', async () => {
    await Tenant.updateOne({ _id: A.tenant._id }, { $set: { 'features.pages:reports': false } });
    expect((await revenue(A.adminToken)).status).toBe(200);
  });
});
