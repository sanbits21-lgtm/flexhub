// The lighter question behind the top bar's bell, and the indexes the dashboards rely on.
const { app, request, connect, disconnect, seedTenant, createMember, auth } = require('./helpers');
const Member = require('../models/Member');
const Attendance = require('../models/Attendance');
const Booking = require('../models/Booking');
const User = require('../models/User');
const Equipment = require('../models/Equipment');
const migrations = require('../utils/migrations');

const DAY = 86400000;
let A; let B;

const memberEnding = async (gym, days, phone, extra = {}) => {
  const m = await createMember(gym.managerToken, { branchId: gym.branch._id.toString(), planId: gym.plan._id.toString(), name: `Ends ${days}`, phone });
  await Member.updateOne({ _id: m._id }, { membershipEnd: new Date(Date.now() + days * DAY), ...extra });
  return m;
};

beforeAll(async () => {
  await connect();
  A = await seedTenant('bell');
  B = await seedTenant('quiet');
  await memberEnding(A, -10, '9700000001');
  await memberEnding(A, -1, '9700000002');
  await memberEnding(A, 3, '9700000003');
  await memberEnding(A, 30, '9700000004');
  await memberEnding(A, -5, '9700000005', { membershipStatus: 'frozen' });
  await memberEnding(A, 2, '9700000006', { isActive: false });
}, 90000);
afterAll(async () => { await disconnect(); });

const alerts = (token, query = '') => request(app).get(`/api/dashboard/alerts${query}`).set(auth(token));
const summary = (token) => request(app).get('/api/dashboard/summary').set(auth(token));

describe('notification counts', () => {
  it('are the same numbers the owner summary shows', async () => {
    const [a, s] = [await alerts(A.adminToken), await summary(A.adminToken)];
    expect(a.status).toBe(200);
    expect(a.body).toEqual({ expiredCount: 2, expiringSoonCount: 1, pendingRenewals: 0 });
    expect(a.body).toMatchObject({ expiredCount: s.body.expiredCount, expiringSoonCount: s.body.expiringSoonCount });
  });

  it('include "expiring soon" for a branch manager (the bell never showed it: their summary names it differently)', async () => {
    const [a, s] = [await alerts(A.managerToken), await summary(A.managerToken)];
    expect(a.body).toMatchObject({ expiredCount: s.body.expiredCount, expiringSoonCount: s.body.expiringSoon });
    expect(a.body.expiringSoonCount).toBe(1);
  });

  it('stay inside the caller\'s own gym, whatever branch is asked for', async () => {
    expect((await alerts(B.adminToken)).body).toEqual({ expiredCount: 0, expiringSoonCount: 0, pendingRenewals: 0 });
    expect((await alerts(B.adminToken, `?branchId=${A.branch._id}`)).body).toEqual({ expiredCount: 0, expiringSoonCount: 0, pendingRenewals: 0 });
    // a manager cannot widen or move their own branch
    expect((await alerts(B.managerToken, `?branchId=${A.branch._id}`)).body).toEqual({ expiredCount: 0, expiringSoonCount: 0, pendingRenewals: 0 });
  });

  it('are for the owner and branch managers only', async () => {
    expect((await alerts(A.trainerToken)).status).toBe(403);
    expect((await request(app).get('/api/dashboard/alerts')).status).toBe(401);
  });
});

describe('numbers per branch', () => {
  const branches = (token, query = '') => request(app).get(`/api/dashboard/branches${query}`).set(auth(token));
  const Branch = require('../models/Branch');
  let second;

  beforeAll(async () => {
    second = await Branch.create({ tenantId: A.tenant._id, name: 'Zed empty branch' });
    await Equipment.collection.insertOne({ tenantId: A.tenant._id, branchId: A.branch._id, name: 'Rower' });
  });
  afterAll(async () => { await Branch.deleteOne({ _id: second._id }); });

  it('are exactly what the owner summary shows, including a branch with nobody in it', async () => {
    const [b, s] = [await branches(A.adminToken), await summary(A.adminToken)];
    expect(b.status).toBe(200);
    expect(Object.keys(b.body)).toEqual(['perBranch']);
    expect(b.body.perBranch).toEqual(s.body.perBranch);
    expect(s.body.branchCount).toBe(2);
    const main = b.body.perBranch.find((x) => x.branchId === String(A.branch._id));
    // two expired (stored as active), one expiring, one later, one frozen; the deactivated one is not counted
    expect(main).toMatchObject({ activeMembers: 2, totalMembers: 5, trainerCount: 1, equipmentCount: 1 });
    expect(b.body.perBranch.find((x) => x.branchId === String(second._id))).toMatchObject({ activeMembers: 0, totalMembers: 0 });
  });

  it('can be narrowed to one branch', async () => {
    const res = await branches(A.adminToken, `?branchId=${second._id}`);
    expect(res.body.perBranch.map((x) => x.branchName)).toEqual(['Zed empty branch']);
  });

  it('never show another gym', async () => {
    expect((await branches(B.adminToken, `?branchId=${A.branch._id}`)).body.perBranch).toEqual([]);
    expect((await branches(B.adminToken)).body.perBranch.map((x) => x.branchId)).toEqual([String(B.branch._id)]);
  });

  it('are for the owner only', async () => {
    expect((await branches(A.managerToken)).status).toBe(403);
    expect((await branches(A.trainerToken)).status).toBe(403);
  });
});

describe('one active booking per member per class', () => {
  const book = (member, session) => ({ tenantId: A.tenant._id, branchId: A.branch._id, classSessionId: session, memberId: member });
  let member; const session = new (require('mongoose').Types.ObjectId)();

  beforeAll(async () => {
    member = await createMember(A.managerToken, { branchId: A.branch._id.toString(), planId: A.plan._id.toString(), name: 'Books Once', phone: '9700000020' });
    await Booking.createIndexes();
  });

  // The session is made up, so the same-gym check is skipped by writing straight to the collection.
  const insert = (status) => Booking.collection.insertOne({ ...book(new (require('mongoose').Types.ObjectId)(member._id), session), status, bookedAt: new Date() });

  it('is enforced by the database (the rule used to be refused by MongoDB and silently missing)', async () => {
    await insert('booked');
    for (const status of ['booked', 'waitlisted', 'attended', 'no-show']) await expect(insert(status)).rejects.toThrow(/E11000/);
  });

  it('lets a member book again after cancelling, any number of times', async () => {
    await Booking.collection.updateMany({ classSessionId: session }, { $set: { status: 'cancelled' } });
    await insert('cancelled');
    await expect(insert('booked')).resolves.toBeTruthy();
  });
});

describe('indexes', () => {
  const names = async (Model) => (await Model.collection.indexes()).map((i) => i.name);

  it('exist for the questions the dashboards ask', async () => {
    await Promise.all([Attendance, Booking, User, Equipment].map((m) => m.createIndexes()));
    expect(await names(Attendance)).toContain('tenantId_1_branchId_1_checkInAt_-1_memberId_1');
    expect(await names(Booking)).toEqual(expect.arrayContaining(['tenantId_1_branchId_1_bookedAt_-1_status_1', 'tenantId_1_bookedAt_-1_status_1']));
    expect(await names(User)).toContain('tenantId_1_role_1');
    expect(await names(Equipment)).toContain('tenantId_1_nextServiceDue_1');
  });

  it('replace the narrower ones on a database that still has them, and can run again', async () => {
    await Attendance.collection.createIndex({ tenantId: 1, branchId: 1, checkInAt: -1 });
    await Booking.collection.createIndex({ tenantId: 1, branchId: 1 });
    await Booking.collection.createIndex({ tenantId: 1, bookedAt: -1 });
    await migrations.run();
    await migrations.run();
    expect(await names(Attendance)).not.toContain('tenantId_1_branchId_1_checkInAt_-1');
    expect(await names(Booking)).not.toContain('tenantId_1_branchId_1');
    expect(await names(Booking)).not.toContain('tenantId_1_bookedAt_-1');
    expect(await names(Booking)).toContain('tenantId_1_bookedAt_-1_status_1');
  });
});
