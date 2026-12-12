const mongoose = require('mongoose');
const {
  app, request, connect, disconnect, seedTenant, createMember, auth,
} = require('./helpers');
const Tenant = require('../models/Tenant');
const Branch = require('../models/Branch');
const Member = require('../models/Member');
const Attendance = require('../models/Attendance');
const MemberPayment = require('../models/MemberPayment');
const ClassType = require('../models/ClassType');
const ClassSession = require('../models/ClassSession');
const Booking = require('../models/Booking');
const PtSession = require('../models/PtSession');
const { __test } = require('../controllers/dashboardOverviewController');

// The branch dashboard's numbers: every card on the screen has a definition, and each one is checked here against data made for it.
// Several tests make a handful of members through the API (each a few database round trips); a slow remote test database must not turn that into a failure.
jest.setTimeout(180000);

const DAY = 86400000;
const MIN = 60000;
const oid = (id) => new mongoose.Types.ObjectId(String(id));

let A; let B; let other; let mA; let mB;
const get = (t, token = t.managerToken, q = '') => request(app).get(`/api/dashboard/overview${q}`).set(auth(token));
let seq = 0;
const phone = () => `98770${String(10000 + (seq += 1)).padStart(5, '0')}`;
const member = async (t, over = {}) => {
  const m = await createMember(t.managerToken, { branchId: t.branch._id.toString(), planId: t.plan._id.toString(), name: over.name || 'Dash Member', phone: phone() });
  if (over.branchId) await Member.updateOne({ _id: m._id }, { $set: { branchId: over.branchId } });
  if (over.set) await Member.updateOne({ _id: m._id }, { $set: over.set });
  return m;
};
const checkin = (t, m, when, extra = {}) => Attendance.create({ tenantId: t.tenant._id, branchId: extra.branchId || t.branch._id, memberId: m._id, checkInAt: when, method: 'manual', ...extra });
const wipe = async (t) => {
  for (const M of [Member, Attendance, MemberPayment, ClassSession, ClassType, Booking, PtSession]) await M.deleteMany({ tenantId: t.tenant._id });
};
// Joining takes a payment of its own; the money tests start from none.
const wipeMoney = (t) => MemberPayment.deleteMany({ tenantId: t.tenant._id });
// A tiny window right after midnight (India time) cannot be tested for "today" cards, because "a minute ago" can still be yesterday.
// The gym's day is India time. These tests place sessions up to three hours either side of now, so they only mean something when that window stays inside one day (otherwise "today" is missing a session and they fail by clock, not by bug).
const nearMidnight = () => { const p = new Date(Date.now() + 5.5 * 3600e3); const mins = p.getUTCHours() * 60 + p.getUTCMinutes(); return mins < 200 || mins > 1240; };

beforeAll(async () => {
  await connect();
  A = await seedTenant('dash-a');
  B = await seedTenant('dash-b');
  other = await Branch.create({ tenantId: A.tenant._id, name: 'Second Branch' });
  mA = await member(A, { name: 'Alpha One' });
  mB = await member(B, { name: 'Bravo One' });
}, 120000);
afterAll(disconnect);

describe('who can see it', () => {
  it('the owner and a branch manager can; a trainer, a member and a stranger cannot', async () => {
    expect((await get(A, A.adminToken)).status).toBe(200);
    expect((await get(A, A.managerToken)).status).toBe(200);
    expect((await get(A, A.trainerToken)).status).toBe(403);
    expect((await request(app).get('/api/dashboard/overview')).status).toBe(401);
    const a = await request(app).post(`/api/members/${mA._id}/app-access`).set(auth(A.managerToken));
    const login = await request(app).post('/api/member-auth/login').send({ identifier: a.body.memberCode, password: a.body.password });
    expect((await get(A, login.body.token)).status).toBe(403);
  });
});

describe('time zones', () => {
  it('cuts the day at midnight in the branch\'s own zone', () => {
    // 20:00 UTC on 29 Nov is 01:30 on 30 Nov in India: that day began at 18:30 UTC on the 29th.
    expect(__test.startOfDay(new Date('2026-11-29T20:00:00Z'), 'Asia/Kolkata').toISOString()).toBe('2026-11-29T18:30:00.000Z');
    expect(__test.startOfDay(new Date('2026-11-29T10:00:00Z'), 'Asia/Kolkata').toISOString()).toBe('2026-11-28T18:30:00.000Z');
    // New York in winter is UTC-5; in summer (daylight saving) UTC-4.
    expect(__test.startOfDay(new Date('2026-01-15T12:00:00Z'), 'America/New_York').toISOString()).toBe('2026-01-15T05:00:00.000Z');
    expect(__test.startOfDay(new Date('2026-07-15T12:00:00Z'), 'America/New_York').toISOString()).toBe('2026-07-15T04:00:00.000Z');
  });
  it('percent change: nothing to compare with gives no percent, never NaN or Infinity', () => {
    expect(__test.pct(5, 0)).toBeNull();
    expect(__test.pct(0, 0)).toBeNull();
    expect(__test.pct(3, 2)).toBe(50);
    expect(__test.pct(1, 2)).toBe(-50);
  });
});

describe('an empty branch', () => {
  it('answers with zeros and empty lists, not errors or NaN', async () => {
    await wipe(B);
    const r = await get(B);
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toMatch(/NaN|Infinity|undefined/);
    expect(r.body.kpis.checkins).toMatchObject({ value: 0, previous: 0, changePct: null });
    expect(r.body.kpis.checkins.series).toHaveLength(7);
    expect(r.body.kpis.pendingPayments).toMatchObject({ amount: 0, count: 0, overdueCount: 0 });
    expect(r.body.classes).toEqual([]);
    expect(r.body.feed).toEqual([]);
    expect(r.body.attendance.today).toHaveLength(24);
    expect(r.body.attendance.week).toHaveLength(7);
    expect(r.body.attendance.month).toHaveLength(30);
    expect(r.body.attendance.peak).toBeNull();
    mB = await member(B, { name: 'Bravo Again' });
  });
});

describe('the cards', () => {
  beforeEach(async () => { await wipe(A); });

  it("today's check-ins against the same part of yesterday, with a 7-day line", async () => {
    if (nearMidnight()) return;
    const m = [await member(A, { name: 'C1' }), await member(A, { name: 'C2' }), await member(A, { name: 'C3' })];
    const now = Date.now();
    for (const x of m) await checkin(A, x, new Date(now - 2 * MIN));
    await checkin(A, m[0], new Date(now - DAY - 2 * MIN)); await checkin(A, m[1], new Date(now - DAY - 2 * MIN)); // same time yesterday
    await checkin(A, m[2], new Date(now - 3 * DAY)); // an older day: in the line, not in the comparison
    const r = (await get(A)).body;
    expect(r.kpis.checkins).toMatchObject({ value: 3, previous: 2, changePct: 50 });
    expect(r.kpis.checkins.series).toHaveLength(7);
    expect(r.kpis.checkins.series[6].count).toBe(3);
    expect(r.kpis.checkins.series[5].count).toBe(2);
    expect(r.kpis.checkins.series[3].count).toBe(1);
    expect(r.attendance.today.reduce((n, h) => n + h.count, 0)).toBe(3);
    expect(r.attendance.peak.count).toBeGreaterThanOrEqual(1);
    expect(r.attendance.month.reduce((n, d) => n + d.count, 0)).toBe(6);
  });

  it('"currently inside": checked in within 3 hours and not checked out', async () => {
    if (nearMidnight()) return;
    const m = [await member(A, { name: 'In 1' }), await member(A, { name: 'In 2' }), await member(A, { name: 'Out' }), await member(A, { name: 'Forgot' })];
    const now = Date.now();
    await checkin(A, m[0], new Date(now - 10 * MIN));
    await checkin(A, m[1], new Date(now - 90 * MIN));
    await checkin(A, m[2], new Date(now - 60 * MIN), { checkOutAt: new Date(now - 5 * MIN) });
    await checkin(A, m[3], new Date(now - 5 * 3600e3)); // never checked out: not counted as inside any more
    expect((await get(A)).body.kpis.inside.value).toBe(2);
  });

  it('new registrations: the last 7 days against the 7 before', async () => {
    const a = await member(A, { name: 'New Now' }); const b = await member(A, { name: 'New Now 2' });
    const old = await member(A, { name: 'New Last Week' });
    await Member.collection.updateOne({ _id: oid(old._id) }, { $set: { createdAt: new Date(Date.now() - 10 * DAY) } });
    const r = (await get(A)).body.kpis.newMembers;
    expect(r).toMatchObject({ value: 2, previous: 1, changePct: 100 });
    expect(r.series).toHaveLength(7);
    expect(a && b).toBeTruthy();
  });

  it('pending payments: the total, the count, and what is overdue (pending 3 days or more)', async () => {
    const m = await member(A, { name: 'Owes' });
    const mk = (amount, status, ageDays, n) => MemberPayment.create({ tenantId: A.tenant._id, branchId: A.branch._id, memberId: m._id, amount, status, method: 'cash', invoiceNumber: `INV-DASH-${Date.now()}-${n}`, createdAt: new Date(Date.now() - ageDays * DAY) });
    await mk(1000, 'pending', 5, 1); await mk(500, 'pending', 0, 2); await mk(700, 'paid', 5, 3); await mk(300, 'refunded', 5, 4);
    const p = (await get(A)).body.kpis.pendingPayments;
    expect(p).toMatchObject({ amount: 1500, count: 2, overdueAmount: 1000, overdueCount: 1, overdueAfterDays: 3 });
  });

  it('expiring in 7 days, expired this month, and the active members', async () => {
    await member(A, { name: 'Soon', set: { membershipEnd: new Date(Date.now() + 3 * DAY) } });
    await member(A, { name: 'Later', set: { membershipEnd: new Date(Date.now() + 20 * DAY) } });
    await member(A, { name: 'Just Ended', set: { membershipEnd: new Date(Date.now() - MIN) } });
    await member(A, { name: 'Long Ago', set: { membershipEnd: new Date(Date.now() - 100 * DAY) } });
    await member(A, { name: 'Frozen', set: { membershipEnd: new Date(Date.now() + 2 * DAY), membershipStatus: 'frozen' } });
    const r = (await get(A)).body;
    expect(r.kpis.expiring).toMatchObject({ count: 1, windowDays: 7 });
    expect(r.alerts).toMatchObject({ renewalsDue: 1, expiredThisMonth: 1 });
    expect(r.kpis.activeMembers).toBe(2); // Soon and Later: not the two who ended, not the frozen one
  });

  it("only this gym's data is counted", async () => {
    await member(A, { name: 'Mine' });
    await checkin(B, mB, new Date(Date.now() - 2 * MIN));
    const r = (await get(A)).body;
    expect(r.kpis.checkins.value).toBe(0);
    expect(JSON.stringify(r)).not.toMatch(/Bravo/);
  });
});

describe('money and who needs chasing', () => {
  beforeEach(async () => { await wipe(A); });
  const pay = (t, m, amount, over = {}) => MemberPayment.create({ tenantId: t.tenant._id, branchId: t.branch._id, memberId: m._id, amount, status: 'paid', method: 'upi', paidAt: new Date(), invoiceNumber: `INV-OV-${Date.now()}-${(seq += 1)}`, ...over });

  it('revenue this month counts paid money only, and last month only up to the same point', async () => {
    const m = await member(A, { name: 'Payer' });
    await wipeMoney(A);
    const now = new Date();
    const thisMonth = new Date(now.getTime() - MIN);
    await pay(A, m, 1500, { paidAt: thisMonth });
    await pay(A, m, 900, { status: 'pending', paidAt: undefined });
    await pay(A, m, 400, { status: 'refunded', paidAt: thisMonth });
    await pay(A, m, 8000, { paidAt: new Date(now.getTime() - 70 * DAY) }); // two months back: in neither number
    const r = (await get(A)).body.kpis.revenue;
    if (!nearMidnight()) expect(r.month).toBe(1500);
    expect(r.previous).toBe(0);
    expect(r.changePct).toBeNull();
  });

  it('counts everyone on the books, and lists the latest five paid invoices of this gym only', async () => {
    const m = await member(A, { name: 'Many Bills' });
    await member(A, { name: 'Lapsed Long', set: { membershipEnd: new Date(Date.now() - 100 * DAY) } });
    await wipeMoney(A);
    for (let i = 1; i <= 7; i += 1) await pay(A, m, i * 100, { paidAt: new Date(Date.now() - (8 - i) * MIN) });
    await pay(B, await member(B, { name: 'Bravo Payer' }), 5000);
    const r = (await get(A)).body;
    expect(r.kpis.totalMembers).toBe(2);
    expect(r.recentPayments.map((p) => p.amount)).toEqual([700, 600, 500, 400, 300]);
    expect(r.recentPayments[0]).toMatchObject({ member: 'Many Bills', branch: 'dash-a Main', method: 'upi' });
    expect(JSON.stringify(r.recentPayments)).not.toMatch(/Bravo/);
  });

  it('needing action: plans ending soonest, then recently ended, never frozen or far-off ones', async () => {
    const now = Date.now();
    await member(A, { name: 'In Five', set: { membershipEnd: new Date(now + 5 * DAY) } });
    await member(A, { name: 'In Two', set: { membershipEnd: new Date(now + 2 * DAY) } });
    await member(A, { name: 'Just Ended', set: { membershipEnd: new Date(now - MIN) } });
    await member(A, { name: 'Far Off', set: { membershipEnd: new Date(now + 40 * DAY) } });
    await member(A, { name: 'Frozen Soon', set: { membershipEnd: new Date(now + DAY), membershipStatus: 'frozen' } });
    const rows = (await get(A)).body.renewals;
    const names = rows.map((x) => x.name);
    expect(names.slice(0, 2)).toEqual(['In Two', 'In Five']);
    if (!nearMidnight()) expect(names).toEqual(['In Two', 'In Five', 'Just Ended']);
    expect(rows[0]).toMatchObject({ branch: 'dash-a Main', whatsappOptOut: false });
    expect(rows[0].membershipPlanId).toBeTruthy();
    expect(rows[0].planName).toBeTruthy();
    expect(rows[0].phone).toBeTruthy();
  });

  it('keeps room for both kinds, four at most', async () => {
    const now = Date.now();
    for (let i = 1; i <= 5; i += 1) await member(A, { name: `Soon ${i}`, set: { membershipEnd: new Date(now + i * DAY) } });
    for (let i = 1; i <= 5; i += 1) await member(A, { name: `Gone ${i}`, set: { membershipEnd: new Date(now - i * 1000) } });
    const names = (await get(A)).body.renewals.map((x) => x.name);
    expect(names).toHaveLength(4);
    if (!nearMidnight()) expect(names).toEqual(['Soon 1', 'Soon 2', 'Gone 1', 'Gone 2']);
  });
});

describe('classes today', () => {
  beforeEach(async () => { await wipe(A); });
  const klass = (name, cap = 10) => ClassType.create({ tenantId: A.tenant._id, name, durationMinutes: 60, defaultCapacity: cap });
  const session = (ct, start, end, over = {}) => ClassSession.create({ tenantId: A.tenant._id, branchId: A.branch._id, classTypeId: ct._id, startAt: start, endAt: end, trainerId: A.trainer._id, ...over });

  it('shows in progress, upcoming, finished and cancelled, with room, trainer and how full', async () => {
    if (nearMidnight()) return;
    const now = Date.now();
    const yoga = await klass('Yoga', 20); const zumba = await klass('Zumba', 8);
    const live = await session(yoga, new Date(now - 20 * MIN), new Date(now + 20 * MIN), { room: 'Studio A' });
    await session(zumba, new Date(now + 2 * 60 * MIN), new Date(now + 3 * 60 * MIN), { room: 'Floor' });
    await session(yoga, new Date(now - 3 * 60 * MIN), new Date(now - 2 * 60 * MIN));
    await session(zumba, new Date(now + 5 * MIN), new Date(now + 45 * MIN), { status: 'cancelled' });
    const m1 = await member(A, { name: 'Booked 1' }); const m2 = await member(A, { name: 'Booked 2' });
    for (const m of [m1, m2]) await Booking.create({ tenantId: A.tenant._id, branchId: A.branch._id, classSessionId: live._id, memberId: m._id, status: 'booked' });
    await Booking.create({ tenantId: A.tenant._id, branchId: A.branch._id, classSessionId: live._id, memberId: (await member(A, { name: 'Cancelled Booking' }))._id, status: 'cancelled' });
    const rows = (await get(A)).body.classes;
    const by = (s) => rows.filter((r) => r.status === s);
    expect(rows).toHaveLength(4);
    const l = by('in-progress')[0];
    expect(l).toMatchObject({ name: 'Yoga', room: 'Studio A', trainer: 'dash-a trainer', booked: 2, capacity: 20 });
    expect(by('upcoming')).toHaveLength(1);
    expect(by('completed')).toHaveLength(1);
    expect(by('cancelled')).toHaveLength(1);
    expect(rows.map((r) => new Date(r.startAt).getTime())).toEqual([...rows.map((r) => new Date(r.startAt).getTime())].sort((a, b) => a - b)); // in time order
  });

  it("a class from another branch or gym, or another day, is not shown", async () => {
    if (nearMidnight()) return;
    const now = Date.now();
    const ct = await klass('Spin');
    await session(ct, new Date(now - 10 * MIN), new Date(now + 50 * MIN), { branchId: other._id });
    await session(ct, new Date(now + 2 * DAY), new Date(now + 2 * DAY + 3600e3));
    const bCt = await ClassType.create({ tenantId: B.tenant._id, name: 'Not Mine', durationMinutes: 60, defaultCapacity: 5 });
    await ClassSession.create({ tenantId: B.tenant._id, branchId: B.branch._id, classTypeId: bCt._id, startAt: new Date(now - 10 * MIN), endAt: new Date(now + 50 * MIN) });
    const rows = (await get(A)).body.classes;
    expect(rows).toEqual([]);
    // the whole gym (owner, no branch chosen) sees the other branch's class, and still never another gym's
    const all = (await get(A, A.adminToken)).body.classes;
    expect(all.map((c) => c.name)).toEqual(['Spin']);
  });

  it('can show another day with ?date=', async () => {
    const ct = await klass('Pilates');
    const target = new Date(Date.now() + 3 * DAY);
    const key = new Date(target.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
    const noon = new Date(`${key}T06:30:00Z`); // midday in India
    await session(ct, noon, new Date(noon.getTime() + 3600e3));
    const r = await get(A, A.managerToken, `?date=${key}`);
    expect(r.body.date).toBe(key);
    expect(r.body.isToday).toBe(false);
    expect(r.body.classes.map((c) => [c.name, c.status])).toEqual([['Pilates', 'upcoming']]);
    expect(r.body.kpis.inside.value).toBeNull(); // "inside now" means nothing for another day
  });
});

describe('the live feed', () => {
  beforeEach(async () => { await wipe(A); });
  it('the latest check-ins of the day with a badge for each member\'s standing', async () => {
    if (nearMidnight()) return;
    const ok = await member(A, { name: 'Regular', set: { membershipEnd: new Date(Date.now() + 30 * DAY) } });
    const soon = await member(A, { name: 'Ending', set: { membershipEnd: new Date(Date.now() + 2 * DAY) } });
    const gone = await member(A, { name: 'Lapsed', set: { membershipEnd: new Date(Date.now() - 2 * DAY) } });
    const now = Date.now();
    await checkin(A, ok, new Date(now - 3 * MIN)); await checkin(A, soon, new Date(now - 2 * MIN)); await checkin(A, gone, new Date(now - 1 * MIN));
    const feed = (await get(A)).body.feed;
    expect(feed.map((f) => [f.name, f.badge])).toEqual([['Lapsed', 'expired'], ['Ending', 'expiring'], ['Regular', 'member']]); // newest first
    expect(feed[0]).toMatchObject({ method: 'manual', checkOutAt: null });
    expect(typeof feed[0].hasPhoto).toBe('boolean');
  });
  it('shows at most 8 and never anyone else\'s members', async () => {
    if (nearMidnight()) return;
    const now = Date.now();
    for (let i = 0; i < 10; i += 1) await checkin(A, await member(A, { name: `Feed ${i}` }), new Date(now - (i + 1) * MIN));
    await checkin(B, mB, new Date(now - MIN));
    const feed = (await get(A)).body.feed;
    expect(feed).toHaveLength(8);
    expect(feed.every((f) => /^Feed/.test(f.name))).toBe(true);
  });
});

describe('trainer availability', () => {
  beforeEach(async () => { await wipe(A); });
  it('"in session" while a personal-training session is on, "available" otherwise, and who is next', async () => {
    if (nearMidnight()) return;
    const now = Date.now();
    const m = await member(A, { name: 'Trained' });
    await PtSession.create({ tenantId: A.tenant._id, branchId: A.branch._id, trainerId: A.trainer._id, memberId: m._id, startAt: new Date(now - 10 * MIN), endAt: new Date(now + 20 * MIN), status: 'scheduled' });
    const r = (await get(A)).body.trainers.find((t) => t.name === 'dash-a trainer');
    expect(r.status).toBe('in-session');
    expect(new Date(r.busyUntil).getTime()).toBeGreaterThan(now);
    expect(r.sessionsToday).toBe(1);
    await PtSession.deleteMany({ tenantId: A.tenant._id });
    await PtSession.create({ tenantId: A.tenant._id, branchId: A.branch._id, trainerId: A.trainer._id, memberId: m._id, startAt: new Date(now + 90 * MIN), endAt: new Date(now + 150 * MIN), status: 'scheduled' });
    const free = (await get(A)).body.trainers.find((t) => t.name === 'dash-a trainer');
    expect(free.status).toBe('available');
    expect(free.nextAt).toBeTruthy();
  });
  it('a cancelled session does not make a trainer busy, and another day has no live status', async () => {
    if (nearMidnight()) return;
    const now = Date.now();
    const m = await member(A, { name: 'Cancelled' });
    await PtSession.create({ tenantId: A.tenant._id, branchId: A.branch._id, trainerId: A.trainer._id, memberId: m._id, startAt: new Date(now - 10 * MIN), endAt: new Date(now + 20 * MIN), status: 'cancelled' });
    expect((await get(A)).body.trainers.find((t) => t.name === 'dash-a trainer').status).toBe('available');
    const key = new Date(now - DAY + 5.5 * 3600e3).toISOString().slice(0, 10);
    expect((await get(A, A.managerToken, `?date=${key}`)).body.trainers[0].status).toBeNull();
  });
});

describe('branch performance', () => {
  beforeEach(async () => { await wipe(A); });
  it('engagement: active members who came in the last 30 days, with the change from the 30 days before', async () => {
    const ms = [];
    for (let i = 0; i < 4; i += 1) ms.push(await member(A, { name: `Eng ${i}` }));
    const now = Date.now();
    await checkin(A, ms[0], new Date(now - 5 * DAY)); await checkin(A, ms[1], new Date(now - 9 * DAY)); // 2 of 4 now
    await checkin(A, ms[0], new Date(now - 40 * DAY)); // 1 of 4 before
    const row = (await get(A, A.adminToken)).body.performance.find((p) => p.name === 'dash-a Main');
    expect(row).toMatchObject({ engagementPct: 50, deltaPct: 25, activeMembers: 4 });
  });
  it('the owner sees every branch; a branch manager sees only their own', async () => {
    await member(A, { name: 'Second Branch Member', branchId: other._id });
    const owner = (await get(A, A.adminToken)).body.performance.map((p) => p.name).sort();
    expect(owner).toEqual(['Second Branch', 'dash-a Main']);
    const mgr = (await get(A, A.managerToken)).body.performance.map((p) => p.name);
    expect(mgr).toEqual(['dash-a Main']);
  });
  it('a branch with no members shows 0%, not an error', async () => {
    const row = (await get(A, A.adminToken)).body.performance.find((p) => p.name === 'Second Branch');
    expect(row).toMatchObject({ engagementPct: 0, deltaPct: 0, activeMembers: 0 });
  });
});

describe('choosing a branch and a day', () => {
  beforeEach(async () => { await wipe(A); });
  it('the owner can narrow to one branch; a branch manager cannot reach another one', async () => {
    if (nearMidnight()) return;
    const a = await member(A, { name: 'Main Branch' }); const b = await member(A, { name: 'Other Branch', branchId: other._id });
    await checkin(A, a, new Date(Date.now() - 2 * MIN)); await checkin(A, b, new Date(Date.now() - 2 * MIN), { branchId: other._id });
    expect((await get(A, A.adminToken)).body.kpis.checkins.value).toBe(2);
    const one = await get(A, A.adminToken, `?branchId=${other._id}`);
    expect(one.body.kpis.checkins.value).toBe(1);
    expect(one.body.branch.name).toBe('Second Branch');
    const sneaky = await get(A, A.managerToken, `?branchId=${other._id}`);
    expect(sneaky.body.kpis.checkins.value).toBe(1); // their own branch's one, never the other branch's
    expect(sneaky.body.branch.name).toBe('dash-a Main');
  });
  it('rejects a date that is not a date', async () => {
    for (const bad of ['yesterday', '2026-13-45', '29-11-2026', '2026-11-29T10:00', '']) expect((await get(A, A.managerToken, `?date=${encodeURIComponent(bad)}`)).status).toBe(400);
    expect((await get(A, A.managerToken, '?date=2026-11-29&date=2026-11-30')).status).toBe(400);
    expect((await get(A, A.managerToken, '?date=2026-11-29')).status).toBe(200);
  });
  it('tells the screen which parts of the product this gym uses', async () => {
    await Tenant.updateOne({ _id: A.tenant._id }, { $set: { 'features.pages:classes': false, 'features.pages:equipment': false } });
    const r = await get(A);
    expect(r.status).toBe(200);
    expect(r.body.modules).toMatchObject({ classes: false, equipment: false, attendance: true });
    await Tenant.updateOne({ _id: A.tenant._id }, { $unset: { 'features.pages:classes': 1, 'features.pages:equipment': 1 } });
  });
});

describe('the class room', () => {
  it('can be set when a session is created and changed later', async () => {
    const ct = await ClassType.create({ tenantId: A.tenant._id, name: 'Room Test', durationMinutes: 60, defaultCapacity: 5 });
    const start = new Date(Date.now() + 3 * DAY);
    const r = await request(app).post('/api/class-sessions').set(auth(A.managerToken)).send({ classTypeId: String(ct._id), startAt: start.toISOString(), endAt: new Date(start.getTime() + 3600e3).toISOString(), room: 'Studio B' });
    expect(r.status).toBe(201);
    expect(r.body.room).toBe('Studio B');
    const up = await request(app).put(`/api/class-sessions/${r.body._id}`).set(auth(A.managerToken)).send({ room: 'Floor Area' });
    expect(up.status).toBe(200);
    expect(up.body.room).toBe('Floor Area');
    expect((await request(app).put(`/api/class-sessions/${r.body._id}`).set(auth(A.managerToken)).send({ room: 'x'.repeat(80) })).status).toBe(400);
  });
});
