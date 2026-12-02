// Faults found when reviewing for production: a renewal failing halfway, the same member checked in twice, and a server whose
// clock is not the gym's. Run it with TZ=UTC as well: that is what hosts and containers use.
const { spawn } = require('child_process');
const http = require('http');
const net = require('net');
const path = require('path');
const { app, request, connect, disconnect, seedTenant, createMember, auth, login, testUri } = require('./helpers');
const Tenant = require('../models/Tenant');
const Branch = require('../models/Branch');
const Member = require('../models/Member');
const Attendance = require('../models/Attendance');
const MemberPayment = require('../models/MemberPayment');
const RenewalRequest = require('../models/RenewalRequest');
const ClassSession = require('../models/ClassSession');
const MemberLock = require('../models/MemberLock');
const { withMemberLock } = require('../utils/memberLock');
const { monthsIn, dayKey } = require('../utils/zonedTime');

const DAY = 86400000;
const HOUR = 3600000;
const IST = 'Asia/Kolkata';
let A; let phone = 9695000000;

const newMember = async (name) => {
  phone += 1;
  return createMember(A.managerToken, { branchId: A.branch._id.toString(), planId: A.plan._id.toString(), name, phone: String(phone) });
};
const appToken = async (m) => {
  const access = await request(app).post(`/api/members/${m._id}/app-access`).set(auth(A.managerToken));
  return (await request(app).post('/api/member-auth/login').send({ identifier: access.body.memberCode, password: access.body.password })).body.token;
};
const endOf = async (m) => (await Member.findById(m._id)).membershipEnd.getTime();

beforeAll(async () => {
  await connect();
  A = await seedTenant('faults');
  await Tenant.updateOne({ _id: A.tenant._id }, { $set: { upiId: 'f@okbank', maxMembers: 300, 'features.features:memberRenewal': true, 'features.features:qrCheckIn': true, 'features.features:geoCheckIn': true } });
  await Branch.updateOne({ _id: A.branch._id }, { location: { lat: 12.9352, lng: 77.6245, radiusM: 150 } });
}, 120000);
afterAll(disconnect);

describe('a renewal that fails halfway', () => {
  let m; let request_;
  beforeAll(async () => {
    m = await newMember('Halfway');
    await RenewalRequest.init();
    request_ = await RenewalRequest.create({ tenantId: A.tenant._id, branchId: A.branch._id, memberId: m._id, membershipPlanId: A.plan._id, planName: 'Monthly', amount: 1000, upiId: 'f@okbank', utr: '555000111222' });
  });
  const confirm = () => request(app).post(`/api/renewal-requests/${request_._id}/confirm`).set(auth(A.adminToken));

  it('changes nothing when the payment cannot be recorded, and extends exactly once on the retry', async () => {
    const before = await endOf(m);
    const spy = jest.spyOn(MemberPayment, 'create').mockRejectedValueOnce(new Error('database hiccup'));
    expect((await confirm()).status).toBe(500);
    spy.mockRestore();
    expect(await endOf(m)).toBe(before);
    expect((await RenewalRequest.findById(request_._id)).status).toBe('awaiting_confirmation');

    expect((await confirm()).status).toBe(200);
    const days = Math.round((await endOf(m) - before) / DAY);
    expect(days).toBeGreaterThanOrEqual(28);
    expect(days).toBeLessThanOrEqual(31);
    expect(await MemberPayment.countDocuments({ memberId: m._id, gatewayRef: '555000111222' })).toBe(1);
  });

  it('takes the payment back out when the membership cannot be extended', async () => {
    const other = await newMember('Not Extended');
    const before = await endOf(other);
    const payments = await MemberPayment.countDocuments({ memberId: other._id });
    const spy = jest.spyOn(Member, 'findOneAndUpdate').mockImplementationOnce(() => ({ select: () => Promise.reject(new Error('database hiccup')) }));
    const res = await request(app).post(`/api/members/${other._id}/renew`).set(auth(A.managerToken)).send({ membershipPlanId: A.plan._id.toString() });
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(await endOf(other)).toBe(before);
    expect(await MemberPayment.countDocuments({ memberId: other._id })).toBe(payments);
  });
});

describe('the same member at the same moment', () => {
  const inside = (m) => Attendance.countDocuments({ memberId: m._id, checkOutAt: null });
  const visits = (m) => Attendance.countDocuments({ memberId: m._id });
  const checkIn = (m) => request(app).post('/api/attendance/check-in').set(auth(A.managerToken)).send({ memberId: m._id });

  it('is checked in once by two desks pressing together', async () => {
    const m = await newMember('Twice');
    for (let i = 0; i < 8; i += 1) {
      await Attendance.deleteMany({ memberId: m._id });
      const codes = (await Promise.all([checkIn(m), checkIn(m)])).map((r) => r.status).sort();
      expect(codes).toEqual([201, 409]);
      expect(await visits(m)).toBe(1);
    }
    expect(await MemberLock.countDocuments({ _id: String(m._id) })).toBe(0);
  }, 90000);

  it('is not checked straight back out, or back in, when one scan arrives twice', async () => {
    const m = await newMember('Double Scan');
    const token = await appToken(m);
    const pass = (await request(app).get('/api/member-app/pass').set(auth(token))).body.token;
    const scan = () => request(app).post('/api/attendance/scan').set(auth(A.managerToken)).send({ token: pass });

    const coming = await Promise.all([scan(), scan()]);
    expect(coming.map((r) => r.body.action)).toEqual(['checked-in', 'checked-in']);
    expect([await visits(m), await inside(m)]).toEqual([1, 1]);

    await new Promise((r) => setTimeout(r, 50));
    const going = await Promise.all([scan(), scan()]);
    expect(going.map((r) => r.body.action)).toEqual(['checked-out', 'checked-out']);
    expect([await visits(m), await inside(m)]).toEqual([1, 0]);

    // a later, separate scan still works as a new visit
    await new Promise((r) => setTimeout(r, 50));
    expect((await scan()).body.action).toBe('checked-in');
    await new Promise((r) => setTimeout(r, 50));
    expect((await scan()).body.action).toBe('checked-out');
  });

  it('is recorded once when the phone and the desk check them in together', async () => {
    const m = await newMember('Phone And Desk');
    const token = await appToken(m);
    await Member.updateOne({ _id: m._id }, { 'geoCheckIn.enabled': true, 'geoCheckIn.consentAt': new Date() });
    const byPhone = () => request(app).post('/api/member-app/geo/check-in').set(auth(token)).send({ lat: 12.9352, lng: 77.6245, accuracy: 10 });
    const [a, b, c] = await Promise.all([byPhone(), byPhone(), checkIn(m)]);
    expect([a.status, b.status, c.status].filter((s) => s === 201)).toHaveLength(1);
    expect(await visits(m)).toBe(1);
  });

  it('does not stay stuck behind a lock left by a server that died', async () => {
    await MemberLock.create({ _id: 'dead-server', owner: 'x', until: new Date(Date.now() - 1000) });
    await expect(withMemberLock('dead-server', async () => 'done')).resolves.toBe('done');
  });

  it('lets go of the lock when the work fails', async () => {
    await expect(withMemberLock('fails', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    await expect(withMemberLock('fails', async () => 'again')).resolves.toBe('again');
  });
});

describe('the gym\'s clock, whatever the server\'s is', () => {
  // 1:30 in the morning on the 1st of this month in India: still the previous month in UTC.
  const [month] = monthsIn(1, new Date(), IST);
  const early = new Date(month.start.getTime() + 1.5 * HOUR);
  let m;
  beforeAll(async () => {
    m = await newMember('Early Bird');
    await MemberPayment.deleteMany({ tenantId: A.tenant._id });
    await Attendance.deleteMany({ tenantId: A.tenant._id });
    await MemberPayment.create({ tenantId: A.tenant._id, branchId: A.branch._id, memberId: m._id, amount: 5000, method: 'cash', status: 'paid', paidAt: early, createdAt: early, invoiceNumber: `PF-${Date.now()}` });
  });
  const get = (url, token = A.adminToken) => request(app).get(url).set(auth(token));

  it('puts a payment taken just after midnight on the 1st into the new month, on every screen', async () => {
    const owner = (await get('/api/dashboard/summary')).body;
    expect(owner.revenueThisMonth).toBe(5000);
    expect(owner.collectionsByMonth[5].amount).toBe(5000);
    expect(owner.collectionsByMonth[4].amount).toBe(0);
    expect((await get('/api/dashboard/summary', A.managerToken)).body.revenueThisMonth).toBe(5000);
    expect((await get('/api/dashboard/revenue')).body.total).toBe(5000);
    const money = (await get('/api/expenses/summary')).body;
    expect(money.collected).toBe(5000);
    expect(money.monthly[5].collected).toBe(5000);
  });

  it('counts an early morning check-in on its Indian date', async () => {
    const at = new Date(Date.now() - 2 * DAY);
    const key = dayKey(at, IST);
    const oneAm = new Date(new Date(`${key}T01:00:00+05:30`));
    await Attendance.create({ tenantId: A.tenant._id, branchId: A.branch._id, memberId: m._id, checkInAt: oneAm, checkOutAt: oneAm });
    const report = (await get('/api/reports/summary')).body;
    expect(report.attendanceTrend.find((d) => d.date === key.slice(5)).count).toBe(1);
    expect((await get('/api/dashboard/summary')).body.attendanceTrend.find((d) => d._id === key).count).toBe(1);
  });

  it('filters payments by whole Indian days', async () => {
    const key = dayKey(early, IST);
    expect((await get(`/api/payments?from=${key}&to=${key}`)).body.total).toBe(1);
  });

  describe('a real server started on a UTC machine', () => {
    const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
    let child; let port; let out = '';
    const send = (method, url, token, body) => new Promise((resolve, reject) => {
      const data = body ? JSON.stringify(body) : '';
      const req = http.request({ host: '127.0.0.1', port, method, path: url, agent: false, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), ...(token ? { Authorization: `Bearer ${token}` } : {}) } }, (res) => {
        let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
      });
      req.on('error', reject);
      req.end(data);
    });

    beforeAll(async () => {
      port = await freePort();
      child = spawn(process.execPath, ['server.js'], {
        cwd: path.join(__dirname, '..'),
        env: { ...process.env, TZ: 'UTC', NODE_ENV: 'test', PORT: String(port), MONGODB_URI: testUri(), JWT_SECRET: process.env.JWT_SECRET, EXPIRY_NOTICES: 'off', WHATSAPP_AUTO: 'off', ALERTS: 'off', SUPER_ADMIN_EMAIL: '' },
      });
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { out += d; });
      const end = Date.now() + 60000;
      while (!out.includes('Server running on port')) {
        if (Date.now() > end) throw new Error(`server did not start:\n${out}`);
        await new Promise((r) => setTimeout(r, 200));
      }
    }, 70000);
    afterAll(() => { if (child && child.exitCode === null) child.kill(); });

    it('creates a recurring 7:00 class at 7:00 in India', async () => {
      const type = (await request(app).post('/api/class-types').set(auth(A.adminToken)).send({ name: 'Dawn yoga', durationMinutes: 60, defaultCapacity: 10 })).body;
      const day = dayKey(new Date(Date.now() + 3 * DAY), IST);
      const token = await login(A.admin.email);
      const res = await send('POST', '/api/class-sessions/batch', token, { branchId: A.branch._id.toString(), classTypeId: type._id, startDate: day, endDate: day, daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startTime: '07:00' });
      expect(res.status).toBe(201);
      const made = await ClassSession.findById(res.body.created[0]._id);
      expect(made.startAt.toISOString()).toBe(`${day}T01:30:00.000Z`);
    }, 30000);
  });
});
