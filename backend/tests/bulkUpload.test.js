const { app, request, connect, disconnect, seedTenant, createSuperAdmin, auth, uniq } = require('./helpers');
const MemberPayment = require('../models/MemberPayment');
const Member = require('../models/Member');
const digits = () => '9' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0'); // a real 10-digit number: phones are validated

let t;
const branchId = () => t.branch._id.toString();
const planId = () => t.plan._id.toString();

beforeAll(async () => {
  await connect();
  t = await seedTenant('bulk');
}, 60000);
afterAll(disconnect);

const bulkCreate = (members, token = t.managerToken) =>
  request(app).post('/api/members/bulk').set(auth(token)).send({ branchId: branchId(), members });

describe('bulk upload — plan resolution and payment recording', () => {
  it('records a payment at the plan price when a row carries its own plan', async () => {
    const res = await bulkCreate([{ name: 'Row Plan Member', phone: digits(), membershipPlanId: planId() }]);
    expect(res.status).toBe(201);
    expect(res.body.succeeded).toBe(1);
    expect(res.body.paymentsRecorded).toBe(1);

    const member = await Member.findById(res.body.results[0].memberId);
    const payment = await MemberPayment.findOne({ memberId: member._id });
    expect(payment.amount).toBe(t.plan.price);
    expect(payment.method).toBe('cash');
    expect(payment.status).toBe('paid');
    expect(payment.membershipPlanId.toString()).toBe(planId());
  });

  it('records no payment and no plan for a member with neither a row plan nor a batch plan', async () => {
    const res = await bulkCreate([{ name: 'No Plan Member', phone: digits() }]);
    expect(res.status).toBe(201);
    expect(res.body.paymentsRecorded).toBe(0);

    const member = await Member.findById(res.body.results[0].memberId);
    expect(member.membershipPlanId).toBeFalsy();
    expect(await MemberPayment.countDocuments({ memberId: member._id })).toBe(0);
  });

  it('still allows a mix of some rows with a plan and some without in one batch', async () => {
    const res = await bulkCreate([
      { name: 'Mixed With Plan', phone: digits(), membershipPlanId: planId() },
      { name: 'Mixed Without Plan', phone: digits() },
    ]);
    expect(res.status).toBe(201);
    expect(res.body.succeeded).toBe(2);
    expect(res.body.paymentsRecorded).toBe(1);
  });

  it('a row-level plan that fails server-side validation still fails that row only', async () => {
    // Simulates a stale/tampered client sending an id that isn't a real plan for this
    // tenant — should fail just that row with a clear message, not the whole batch.
    const res = await bulkCreate([
      { name: 'Bad Plan Id', phone: digits(), membershipPlanId: '000000000000000000000000' },
      { name: 'Good Row', phone: digits() },
    ]);
    expect(res.status).toBe(201);
    expect(res.body.succeeded).toBe(1);
    expect(res.body.failed).toBe(1);
    expect(res.body.results.find((r) => !r.success).error).toMatch(/plan/i);
  });

  it('audit log records paymentsRecorded in metadata', async () => {
    const superAdmin = await createSuperAdmin();
    await bulkCreate([{ name: 'Audited Member', phone: digits(), membershipPlanId: planId() }]);

    const logs = await request(app).get('/api/audit-logs?limit=10').set(auth(superAdmin.token));
    const entry = logs.body.logs.find((l) => l.action === 'BULK_CREATE_MEMBERS' && l.metadata?.paymentsRecorded === 1);
    expect(entry).toBeTruthy();
  });
});

describe('bulk upload — expiry dates and existing members', () => {
  const day = (d) => new Date(d).toISOString().slice(0, 10);

  it('uses the expiry date from the file instead of start + plan length', async () => {
    const res = await bulkCreate([{ name: 'Has Expiry', phone: digits(), membershipPlanId: planId(), membershipStart: '2026-01-01', membershipEnd: '2026-02-10' }]);
    expect(res.body.succeeded).toBe(1);
    const m = await Member.findById(res.body.results[0].memberId);
    expect(day(m.membershipStart)).toBe('2026-01-01');
    expect(day(m.membershipEnd)).toBe('2026-02-10');
  });

  it('keeps an expiry date for a member with no plan, and a past one is not pushed forward', async () => {
    const res = await bulkCreate([{ name: 'Old Member', phone: digits(), membershipEnd: '2025-03-15' }]);
    expect(res.body.succeeded).toBe(1);
    const m = await Member.findById(res.body.results[0].memberId);
    expect(day(m.membershipEnd)).toBe('2025-03-15');
    expect(m.membershipStart.getTime()).toBeLessThanOrEqual(m.membershipEnd.getTime());
  });

  it('refuses a row whose expiry is before its start, or whose date cannot be read, with a clear message', async () => {
    const res = await bulkCreate([
      { name: 'Backwards', phone: digits(), membershipStart: '2026-05-01', membershipEnd: '2026-04-01' },
      { name: 'Garbage', phone: digits(), membershipStart: 'not a date' },
      { name: 'Flagged', phone: digits(), dateProblem: 'Expiry Date' },
    ]);
    expect(res.body.succeeded).toBe(0);
    expect(res.body.results[0].error).toMatch(/before the start/i);
    expect(res.body.results[1].error).toMatch(/not a valid date/i);
    expect(res.body.results[2].error).toMatch(/could not be read as a date/i);
  });

  it('records no payments when told these are existing members', async () => {
    const phone = digits();
    const res = await request(app).post('/api/members/bulk').set(auth(t.managerToken))
      .send({ branchId: branchId(), recordPayments: false, members: [{ name: 'Already Paid', phone, membershipPlanId: planId() }] });
    expect(res.body.succeeded).toBe(1);
    expect(res.body.paymentsRecorded).toBe(0);
    expect(await MemberPayment.countDocuments({ memberId: res.body.results[0].memberId })).toBe(0);
  });
});
