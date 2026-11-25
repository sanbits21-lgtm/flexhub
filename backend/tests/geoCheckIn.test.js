const { app, request, connect, disconnect, seedTenant, createMember, auth } = require('./helpers');
const Tenant = require('../models/Tenant');
const Attendance = require('../models/Attendance');
const Member = require('../models/Member');
const { distanceMetres } = require('../utils/geo');

// Check-in by the phone's location: opt-in, judged on the server, the position never stored.
const GYM = { lat: 12.9716, lng: 77.5946 };
// A point `m` metres due north of the gym (1 degree of latitude is about 111,195 m).
const northOf = (m) => ({ lat: GYM.lat + m / 111195, lng: GYM.lng });
const setFlag = (tenant, key, value) => Tenant.updateOne({ _id: tenant._id }, { $set: { [`features.${key}`]: value } });

let A; let B; let me; let meToken; let other; let otherToken;
const login = async (t, m) => {
  const a = await request(app).post(`/api/members/${m._id}/app-access`).set(auth(t.managerToken));
  const l = await request(app).post('/api/member-auth/login').send({ identifier: a.body.memberCode, password: a.body.password });
  return l.body.token;
};
const newMember = (t, over) => createMember(t.managerToken, { branchId: t.branch._id.toString(), planId: t.plan._id.toString(), ...over });
const status = (tok = meToken) => request(app).get('/api/member-app/geo').set(auth(tok));
const optIn = (enabled, tok = meToken) => request(app).put('/api/member-app/geo').set(auth(tok)).send({ enabled });
const checkIn = (pos, accuracy = 15, tok = meToken) => request(app).post('/api/member-app/geo/check-in').set(auth(tok)).send({ ...pos, ...(accuracy === 'omit' ? {} : { accuracy }) });
const checkOut = (tok = meToken) => request(app).post('/api/member-app/geo/check-out').set(auth(tok)).send({});
const setLocation = (t, location) => request(app).put(`/api/branches/${t.branch._id}`).set(auth(t.adminToken)).send({ name: t.branch.name, location });

beforeAll(async () => {
  await connect();
  A = await seedTenant('geo-a');
  B = await seedTenant('geo-b');
  me = await newMember(A, { name: 'Geo Member', phone: '9720000001' });
  other = await newMember(B, { name: 'Other Gym Member', phone: '9720000002' });
  meToken = await login(A, me);
  otherToken = await login(B, other);
}, 120000);
afterAll(disconnect);

describe('the distance maths', () => {
  it('measures metres between two points', () => {
    expect(Math.round(distanceMetres(GYM, northOf(100)))).toBe(100);
    expect(Math.round(distanceMetres(GYM, GYM))).toBe(0);
  });
});

describe('off by default', () => {
  it('is closed for a gym that has not switched it on', async () => {
    expect((await status()).status).toBe(403);
    expect((await optIn(true)).status).toBe(403);
    expect((await checkIn(GYM)).status).toBe(403);
  });
});

describe('the gym sets where it is', () => {
  it('saves a valid location and refuses nonsense', async () => {
    expect((await setLocation(A, { lat: GYM.lat, lng: GYM.lng, radiusM: 120 })).body.location).toMatchObject({ lat: GYM.lat, lng: GYM.lng, radiusM: 120 });
    for (const bad of [{ lat: 95, lng: 10 }, { lat: 'x', lng: 1 }, { lat: 0, lng: 0 }, { lat: GYM.lat, lng: GYM.lng, radiusM: 5 }, { lat: GYM.lat, lng: GYM.lng, radiusM: 5000 }]) {
      expect((await setLocation(A, bad)).status).toBe(400);
    }
    // a failed save changes nothing
    expect((await request(app).get(`/api/branches/${A.branch._id}`).set(auth(A.adminToken))).body.location.radiusM).toBe(120);
  });
  it('lets a branch manager read but not move it', async () => {
    expect((await request(app).put(`/api/branches/${A.branch._id}`).set(auth(A.managerToken)).send({ location: { lat: 1, lng: 2 } })).status).toBe(403);
  });
});

describe('opt-in, then check in by location', () => {
  beforeAll(() => setFlag(A.tenant, 'features:geoCheckIn', true));

  it('needs the member to opt in first, and says so', async () => {
    const r = await checkIn(GYM);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('not-opted-in');
    const s = await status();
    expect(s.body).toMatchObject({ enabled: false, available: true, radiusM: 120, checkedIn: false });
  });

  it('records the choice and when it was made, and can be undone', async () => {
    const on = await optIn(true);
    expect(on.status).toBe(200);
    expect(on.body.enabled).toBe(true);
    expect(new Date(on.body.consentAt).getTime()).toBeGreaterThan(Date.now() - 60000);
    expect((await optIn('yes')).status).toBe(400);
  });

  it('checks in inside the circle, and a repeat does not make a second visit', async () => {
    const first = await checkIn(northOf(60));
    expect(first.status).toBe(201);
    expect(first.body.action).toBe('checked-in');
    const again = await checkIn(northOf(30));
    expect(again.status).toBe(200);
    expect(again.body.action).toBe('already-checked-in');
    const rows = await Attendance.find({ memberId: me._id });
    expect(rows).toHaveLength(1);
    expect(rows[0].method).toBe('geo');
    expect((await status()).body.checkedIn).toBe(true);
  });

  it('never stores where the member was', async () => {
    const row = JSON.stringify((await Attendance.findOne({ memberId: me._id }).lean()));
    expect(row).not.toMatch(/lat|lng|accuracy|location/i);
    const mem = JSON.stringify(await Member.findById(me._id).lean());
    expect(mem).not.toContain(String(GYM.lat).slice(0, 6));
  });

  it('checks out without needing a position', async () => {
    const out = await checkOut();
    expect(out.body.action).toBe('checked-out');
    expect((await checkOut()).body.action).toBe('not-checked-in');
    expect((await Attendance.findOne({ memberId: me._id })).checkOutAt).not.toBeNull();
  });

  it('refuses outside the circle and says roughly how far', async () => {
    const r = await checkIn(northOf(400));
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('too-far');
    expect(r.body.message).toMatch(/about 400 m/);
    expect(await Attendance.countDocuments({ memberId: me._id })).toBe(1);
  });

  it('refuses a reading that is too imprecise to trust, even if it lands inside', async () => {
    const r = await checkIn(GYM, 250);
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('imprecise');
    expect((await checkIn(GYM, 'omit')).status).toBe(422);
    expect((await checkIn(GYM, null)).status).toBe(422); // null is not "0 m"
    expect((await checkIn(GYM, '15')).status).toBe(422);
    expect(await Attendance.countDocuments({ memberId: me._id })).toBe(1);
  });

  it('refuses garbage positions', async () => {
    for (const bad of [{ lat: 'a', lng: 'b' }, { lat: 91, lng: 0 }, {}, { lat: 0, lng: 0 }]) {
      expect((await checkIn(bad)).status).toBe(400);
    }
  });

  it('turning it off stops it again', async () => {
    expect((await optIn(false)).body).toMatchObject({ enabled: false, consentAt: null });
    expect((await checkIn(GYM)).body.code).toBe('not-opted-in');
    await optIn(true);
  });

  it('keeps the usual rules: an expired membership cannot check in', async () => {
    await checkOut(); // not inside, so the rules are what is tested
    await Member.updateOne({ _id: me._id }, { $set: { membershipEnd: new Date(Date.now() - 5 * 86400000) } });
    const r = await checkIn(GYM);
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('not-allowed');
    await Member.updateOne({ _id: me._id }, { $set: { membershipEnd: new Date(Date.now() + 30 * 86400000) } });
  });

  it('explains when the gym has not set its location', async () => {
    await setLocation(A, null);
    expect((await status()).body.available).toBe(false);
    const r = await checkIn(GYM);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('no-location');
  });
});

describe("one gym's location does not work for another gym's member", () => {
  it("a member of gym B cannot check in at gym A's spot", async () => {
    await setFlag(B.tenant, 'features:geoCheckIn', true);
    await optIn(true, otherToken);
    await setLocation(A, { lat: GYM.lat, lng: GYM.lng });
    // B has no location of its own, so being at A's gym does not help
    expect((await checkIn(GYM, 15, otherToken)).body.code).toBe('no-location');
    await setLocation(B, { lat: 28.6139, lng: 77.209 });
    expect((await checkIn(GYM, 15, otherToken)).body.code).toBe('too-far');
    expect((await checkIn({ lat: 28.6139, lng: 77.209 }, 15, otherToken)).status).toBe(201);
    expect(await Attendance.countDocuments({ memberId: other._id, tenantId: B.tenant._id })).toBe(1);
  });
  it('staff cannot use the member endpoints', async () => {
    expect((await request(app).get('/api/member-app/geo').set(auth(A.managerToken))).status).toBe(403);
  });
});

describe('automatic check-in waits for a 15 minute stay', () => {
  const arrive = (pos = GYM, accuracy = 15) => request(app).post('/api/member-app/geo/arrive').set(auth(meToken)).send({ ...pos, accuracy });
  const confirm = (pos = GYM, accuracy = 15) => request(app).post('/api/member-app/geo/confirm').set(auth(meToken)).send({ ...pos, accuracy });
  const minutesAgo = (m) => Member.updateOne({ _id: me._id }, { $set: { 'geoCheckIn.arrivedAt': new Date(Date.now() - m * 60000) } });
  const visits = () => Attendance.find({ memberId: me._id }).sort({ checkInAt: 1 }).lean();
  let before;

  beforeAll(async () => {
    await setLocation(A, { lat: GYM.lat, lng: GYM.lng, radiusM: 120 });
    await optIn(true);
    await Attendance.deleteMany({ memberId: me._id });
    await Member.updateOne({ _id: me._id }, { $set: { membershipEnd: new Date(Date.now() + 30 * 86400000) } });
    before = (await visits()).length;
  });

  it('records nothing on arrival, only that they arrived', async () => {
    const r = await arrive(northOf(40));
    expect(r.status).toBe(202);
    expect(r.body.action).toBe('pending');
    expect(new Date(r.body.confirmAfter) - new Date(r.body.arrivedAt)).toBe(15 * 60000);
    expect(await visits()).toHaveLength(before);
    expect((await status()).body.pendingSince).toBeTruthy();
    expect(JSON.stringify(await Member.findById(me._id).lean())).not.toContain(String(GYM.lat).slice(0, 6));
  });

  it('keeps the first arrival time when the phone reports arriving again', async () => {
    await minutesAgo(5);
    const first = (await Member.findById(me._id).lean()).geoCheckIn.arrivedAt;
    await arrive();
    expect((await Member.findById(me._id).lean()).geoCheckIn.arrivedAt).toEqual(first);
  });

  it('is not counted before the 15 minutes are up', async () => {
    await minutesAgo(10);
    const r = await confirm();
    expect(r.status).toBe(202);
    expect(r.body.secondsLeft).toBeGreaterThan(280);
    expect(await visits()).toHaveLength(before);
  });

  it('is counted after 15 minutes if the phone is still there, dated from the arrival', async () => {
    await minutesAgo(16);
    const r = await confirm();
    expect(r.status).toBe(201);
    const rows = await visits();
    expect(rows).toHaveLength(before + 1);
    expect(rows[before].method).toBe('geo');
    expect(Date.now() - new Date(rows[before].checkInAt).getTime()).toBeGreaterThan(15 * 60000);
    expect(rows[before].checkOutAt).toBeNull();
    expect((await status()).body.pendingSince).toBeNull();
    await checkOut();
  });

  it('is not counted if the phone is no longer near the gym when it confirms', async () => {
    await arrive();
    await minutesAgo(20);
    const r = await confirm(northOf(900));
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('too-far');
    expect(await visits()).toHaveLength(before + 1);
  });

  it('leaving before 15 minutes cancels it, and nothing is recorded', async () => {
    await minutesAgo(6);
    const out = await checkOut();
    expect(out.body.action).toBe('cancelled');
    expect(await visits()).toHaveLength(before + 1);
    expect((await Member.findById(me._id).lean()).geoCheckIn.arrivedAt).toBeNull();
  });

  it('leaving after a long enough stay records the whole visit, from arrival to leaving', async () => {
    await arrive();
    await minutesAgo(50);
    const out = await checkOut();
    expect(out.status).toBe(201);
    expect(out.body.action).toBe('checked-in-and-out');
    const rows = await visits();
    expect(rows).toHaveLength(before + 2);
    expect(rows.some((r) => r.checkOutAt && new Date(r.checkOutAt) - new Date(r.checkInAt) > 49 * 60000)).toBe(true);
  });

  it('forgets an arrival that was never finished', async () => {
    await arrive();
    await minutesAgo(7 * 60);
    expect((await confirm()).body.action).toBe('no-arrival');
    expect((await Member.findById(me._id).lean()).geoCheckIn.arrivedAt).toBeNull();
    expect((await confirm()).body.action).toBe('no-arrival');
  });

  it('applies the usual rules, needs the opt-in, and the tap is still instant', async () => {
    await Member.updateOne({ _id: me._id }, { $set: { membershipEnd: new Date(Date.now() - 5 * 86400000) } });
    await arrive();
    await minutesAgo(20);
    expect((await confirm()).body.code).toBe('not-allowed');
    await Member.updateOne({ _id: me._id }, { $set: { membershipEnd: new Date(Date.now() + 30 * 86400000) } });
    await optIn(false);
    expect((await arrive()).body.code).toBe('not-opted-in');
    await optIn(true);
    const tap = await checkIn(GYM);
    expect(tap.status).toBe(201); // a member who taps the button is there and says so: no waiting
    await checkOut();
  });
});
