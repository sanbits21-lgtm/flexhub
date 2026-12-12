// Feature-by-feature checks for screens that had no test of their own: class bookings, class types, equipment upkeep,
// a trainer's roster, a member's progress and payments, platform admins, member sign-out and the branch cards.
// Each feature is tried as the people who may use it, as the people who may not, and from another gym.
const {
  app, request, connect, disconnect, seedTenant, createSuperAdmin, createMember, auth, login, uniq, PASSWORD,
} = require('./helpers');
const ClassType = require('../models/ClassType');
const ClassSession = require('../models/ClassSession');
const Equipment = require('../models/Equipment');
const Member = require('../models/Member');
const Branch = require('../models/Branch');
const User = require('../models/User');

const DAY = 24 * 3600e3;
let A; let B; let superAdmin; let slot = 0;

beforeAll(async () => {
  await connect();
  A = await seedTenant('roleA');
  B = await seedTenant('roleB');
  superAdmin = await createSuperAdmin();
});
afterAll(disconnect);

const get = (token, url) => request(app).get(url).set(auth(token));
const post = (token, url, body = {}) => request(app).post(url).set(auth(token)).send(body);
const put = (token, url, body = {}) => request(app).put(url).set(auth(token)).send(body);
const del = (token, url) => request(app).delete(url).set(auth(token));

// A class session in A's branch, run by A's trainer, with the given number of places.
const makeSession = async (capacity, { trainerId = A.trainer._id } = {}) => {
  const ct = await ClassType.create({ tenantId: A.tenant._id, name: uniq('Yoga'), durationMinutes: 60, defaultCapacity: 10 });
  slot += 1; // each session its own hour, so one trainer is never double-booked
  const start = new Date(Date.now() + 2 * DAY + slot * 2 * 3600e3);
  const res = await post(A.managerToken, '/api/class-sessions', {
    classTypeId: String(ct._id), trainerId: String(trainerId), startAt: start.toISOString(), endAt: new Date(start.getTime() + 3600e3).toISOString(), capacity,
  });
  if (res.status !== 201) throw new Error(`session failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
const newMember = (t, name) => createMember(t.managerToken, { branchId: t.branch._id.toString(), planId: t.plan._id.toString(), name, phone: `9${Math.floor(100000000 + Math.random() * 899999999)}` });

describe('class bookings', () => {
  it('books a member, puts the next one on the waiting list when the class is full, and promotes them when someone cancels', async () => {
    const s = await makeSession(1);
    const [m1, m2] = [await newMember(A, 'Book One'), await newMember(A, 'Book Two')];
    const b1 = await post(A.managerToken, '/api/bookings', { classSessionId: s._id, memberId: m1._id });
    const b2 = await post(A.managerToken, '/api/bookings', { classSessionId: s._id, memberId: m2._id });
    expect(b1.status).toBe(201);
    expect(b1.body.status).toBe('booked');
    expect(b2.status).toBe(201);
    expect(b2.body.status).toBe('waitlisted');

    const cancelled = await post(A.managerToken, `/api/bookings/${b1.body._id}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
    const list = await get(A.managerToken, `/api/bookings?classSessionId=${s._id}`);
    expect(list.body.find((b) => b._id === b2.body._id).status).toBe('booked');
  });

  it('refuses a second active booking for the same member, and cancelling twice', async () => {
    const s = await makeSession(5);
    const m = await newMember(A, 'Twice Booked');
    const first = await post(A.managerToken, '/api/bookings', { classSessionId: s._id, memberId: m._id });
    expect((await post(A.managerToken, '/api/bookings', { classSessionId: s._id, memberId: m._id })).status).toBe(409);
    expect((await post(A.managerToken, `/api/bookings/${first.body._id}/cancel`)).status).toBe(200);
    expect((await post(A.managerToken, `/api/bookings/${first.body._id}/cancel`)).status).toBe(400);
    // After cancelling, the same member can book again.
    expect((await post(A.managerToken, '/api/bookings', { classSessionId: s._id, memberId: m._id })).status).toBe(201);
  });

  it('marks attended or no-show only for a booked member, and only once', async () => {
    const s = await makeSession(3);
    const [m1, m2, m3] = [await newMember(A, 'Att One'), await newMember(A, 'Att Two'), await newMember(A, 'Att Three')];
    const b1 = (await post(A.managerToken, '/api/bookings', { classSessionId: s._id, memberId: m1._id })).body;
    const b2 = (await post(A.managerToken, '/api/bookings', { classSessionId: s._id, memberId: m2._id })).body;
    const b3 = (await post(A.managerToken, '/api/bookings', { classSessionId: s._id, memberId: m3._id })).body;
    expect((await post(A.managerToken, `/api/bookings/${b1._id}/attended`)).body.status).toBe('attended');
    expect((await post(A.managerToken, `/api/bookings/${b2._id}/no-show`)).body.status).toBe('no-show');
    expect((await post(A.managerToken, `/api/bookings/${b1._id}/attended`)).status).toBe(400); // already marked
    expect((await post(A.managerToken, `/api/bookings/${b1._id}/no-show`)).status).toBe(400);
    await post(A.managerToken, `/api/bookings/${b3._id}/cancel`);
    expect((await post(A.managerToken, `/api/bookings/${b3._id}/attended`)).status).toBe(400); // cancelled has nothing to mark
  });

  it('a trainer sees and marks only their own classes, never another trainer\'s', async () => {
    const other = await User.create({ name: 'Other Trainer', email: `${uniq('ot')}@example.com`, phone: '9000000077', password: PASSWORD, role: 'trainer', tenantId: A.tenant._id, branchId: A.branch._id });
    const mine = await makeSession(5);
    const theirs = await makeSession(5, { trainerId: other._id });
    const m = await newMember(A, 'Roster Person');
    const mineBooking = (await post(A.managerToken, '/api/bookings', { classSessionId: mine._id, memberId: m._id })).body;
    const theirBooking = (await post(A.managerToken, '/api/bookings', { classSessionId: theirs._id, memberId: m._id })).body;

    const roster = await get(A.trainerToken, '/api/bookings');
    expect(roster.status).toBe(200);
    const ids = roster.body.map((b) => b._id);
    expect(ids).toContain(mineBooking._id);
    expect(ids).not.toContain(theirBooking._id);
    expect((await post(A.trainerToken, `/api/bookings/${theirBooking._id}/attended`)).status).toBe(404);
    expect((await post(A.trainerToken, `/api/bookings/${mineBooking._id}/attended`)).status).toBe(200);
    // Naming the other trainer's session in the query does not open it up.
    expect((await get(A.trainerToken, `/api/bookings?classSessionId=${theirs._id}`)).body).toHaveLength(0);
  });

  it('another gym cannot see, change or book into this gym\'s classes', async () => {
    const s = await makeSession(5);
    const m = await newMember(A, 'Private Person');
    const b = (await post(A.managerToken, '/api/bookings', { classSessionId: s._id, memberId: m._id })).body;
    expect((await post(B.managerToken, `/api/bookings/${b._id}/cancel`)).status).toBe(404);
    expect((await post(B.managerToken, `/api/bookings/${b._id}/attended`)).status).toBe(404);
    expect((await post(B.adminToken, `/api/bookings/${b._id}/no-show`)).status).toBe(404);
    expect((await post(B.managerToken, '/api/bookings', { classSessionId: s._id, memberId: m._id })).status).toBe(404);
    expect((await get(B.adminToken, '/api/bookings')).body.map((x) => x._id)).not.toContain(b._id);
    expect((await get(B.adminToken, `/api/class-sessions/${s._id}`)).status).toBe(404);
  });

  it('refuses a member who is not in the class\'s branch, an unknown session, and anyone not signed in', async () => {
    const s = await makeSession(5);
    const stranger = await newMember(B, 'Wrong Gym');
    expect((await post(A.managerToken, '/api/bookings', { classSessionId: s._id, memberId: stranger._id })).status).toBe(400);
    expect((await post(A.managerToken, '/api/bookings', { classSessionId: '64b000000000000000000000', memberId: stranger._id })).status).toBe(404);
    expect((await post(A.managerToken, '/api/bookings', { classSessionId: 'nope', memberId: stranger._id })).status).toBe(400);
    expect((await request(app).post('/api/bookings').send({})).status).toBe(401);
  });
});

describe('class types', () => {
  it('a manager edits a class type and the fields they did not touch stay as they were', async () => {
    const made = await post(A.adminToken, '/api/class-types', { name: 'Spin', description: 'Cycling', durationMinutes: 45, defaultCapacity: 12, branchId: String(A.branch._id) });
    expect(made.status).toBe(201);
    const up = await put(A.adminToken, `/api/class-types/${made.body._id}`, { name: 'Spin Pro', branchId: String(A.branch._id) });
    expect(up.status).toBe(200);
    expect(up.body).toMatchObject({ name: 'Spin Pro', description: 'Cycling', durationMinutes: 45, defaultCapacity: 12 });
  });

  it('keeps the branch when an edit does not mention it', async () => {
    const made = await post(A.adminToken, '/api/class-types', { name: 'Boxing', durationMinutes: 60, defaultCapacity: 8, branchId: String(A.branch._id) });
    const up = await put(A.adminToken, `/api/class-types/${made.body._id}`, { defaultCapacity: 9 });
    expect(up.status).toBe(200);
    expect(String(up.body.branchId)).toBe(String(A.branch._id));
  });

  it('deactivating hides nothing that already happened: the type stays, marked inactive', async () => {
    const made = await post(A.adminToken, '/api/class-types', { name: 'Pilates', durationMinutes: 50, defaultCapacity: 6 });
    expect((await del(A.adminToken, `/api/class-types/${made.body._id}`)).status).toBe(200);
    expect((await ClassType.findById(made.body._id)).isActive).toBe(false);
  });

  it('a trainer can look but not change; another gym cannot touch it; unknown ids are 404', async () => {
    const made = await post(A.adminToken, '/api/class-types', { name: 'Zumba', durationMinutes: 40, defaultCapacity: 20 });
    expect((await get(A.trainerToken, '/api/class-types')).status).toBe(200);
    expect((await put(A.trainerToken, `/api/class-types/${made.body._id}`, { name: 'Hacked' })).status).toBe(403);
    expect((await del(A.trainerToken, `/api/class-types/${made.body._id}`)).status).toBe(403);
    expect((await put(B.adminToken, `/api/class-types/${made.body._id}`, { name: 'Stolen' })).status).toBe(404);
    expect((await del(B.adminToken, `/api/class-types/${made.body._id}`)).status).toBe(404);
    expect((await ClassType.findById(made.body._id)).name).toBe('Zumba');
    expect((await put(A.adminToken, '/api/class-types/64b000000000000000000000', { name: 'x' })).status).toBe(404);
    expect((await get(B.adminToken, '/api/class-types')).body.map((c) => c._id)).not.toContain(made.body._id);
  });

  it('refuses a class type with no name, a zero length or zero places', async () => {
    expect((await post(A.adminToken, '/api/class-types', { name: '', durationMinutes: 60, defaultCapacity: 5 })).status).toBe(400);
    expect((await post(A.adminToken, '/api/class-types', { name: 'Odd', durationMinutes: 0, defaultCapacity: 5 })).status).toBe(400);
    expect((await post(A.adminToken, '/api/class-types', { name: 'Odd', durationMinutes: 60, defaultCapacity: 0 })).status).toBe(400);
  });
});

describe('equipment upkeep', () => {
  const make = (t, extra = {}) => Equipment.create({ tenantId: t.tenant._id, branchId: t.branch._id, name: uniq('Treadmill'), category: 'cardio', ...extra });

  it('edits equipment, and a partial edit leaves the other fields alone', async () => {
    const eq = await make(A, { notes: 'near the door' });
    const up = await put(A.managerToken, `/api/equipment/${eq._id}`, { status: 'under_maintenance' });
    expect(up.status).toBe(200);
    expect(up.body.status).toBe('under_maintenance');
    expect(up.body.notes).toBe('near the door');
    expect(up.body.name).toBe(eq.name);
  });

  it('lists only equipment whose service is due, for this gym', async () => {
    const due = await make(A, { nextServiceDue: new Date(Date.now() - DAY) });
    const later = await make(A, { nextServiceDue: new Date(Date.now() + 30 * DAY) });
    const theirsDue = await make(B, { nextServiceDue: new Date(Date.now() - DAY) });
    const ids = (await get(A.adminToken, '/api/equipment/maintenance-due')).body.map((e) => e._id);
    expect(ids).toContain(String(due._id));
    expect(ids).not.toContain(String(later._id));
    expect(ids).not.toContain(String(theirsDue._id));
  });

  it('retiring keeps the record but marks it retired', async () => {
    const eq = await make(A);
    expect((await del(A.managerToken, `/api/equipment/${eq._id}`)).status).toBe(200);
    expect((await Equipment.findById(eq._id)).status).toBe('retired');
  });

  it('a trainer cannot use it; another gym cannot change or retire it', async () => {
    const eq = await make(A);
    expect((await put(A.trainerToken, `/api/equipment/${eq._id}`, { name: 'x' })).status).toBe(403);
    expect((await del(A.trainerToken, `/api/equipment/${eq._id}`)).status).toBe(403);
    expect((await get(A.trainerToken, '/api/equipment/maintenance-due')).status).toBe(403);
    expect((await put(B.adminToken, `/api/equipment/${eq._id}`, { name: 'Stolen' })).status).toBe(404);
    expect((await del(B.adminToken, `/api/equipment/${eq._id}`)).status).toBe(404);
    expect((await Equipment.findById(eq._id)).status).not.toBe('retired');
  });
});

describe('a trainer\'s roster', () => {
  it('lists the trainer\'s active members, not anyone else\'s, and not people who have left', async () => {
    const mine = await newMember(A, 'Mine Active');
    const left = await newMember(A, 'Mine Left');
    const notMine = await newMember(A, 'Not Mine');
    await Member.updateOne({ _id: mine._id }, { assignedTrainerId: A.trainer._id });
    await Member.updateOne({ _id: left._id }, { assignedTrainerId: A.trainer._id, isActive: false });
    const res = await get(A.adminToken, `/api/staff/${A.trainer._id}/assigned-members`);
    expect(res.status).toBe(200);
    const names = res.body.map((m) => m.name);
    expect(names).toContain('Mine Active');
    expect(names).not.toContain('Mine Left');
    expect(names).not.toContain('Not Mine');
    expect(notMine._id).toBeTruthy();
  });

  it('is private to the gym, and the people who are not staff cannot read it', async () => {
    expect((await get(B.adminToken, `/api/staff/${A.trainer._id}/assigned-members`)).status).toBe(404);
    expect((await get(A.adminToken, `/api/staff/${A.manager._id}/assigned-members`)).status).toBe(404); // a manager is not a trainer
    expect((await request(app).get(`/api/staff/${A.trainer._id}/assigned-members`)).status).toBe(401);
  });
});

describe('a member\'s progress and payments (staff view)', () => {
  it('shows body measurements to the gym\'s staff and nobody else', async () => {
    const m = await newMember(A, 'Progress Person');
    await post(A.managerToken, `/api/members/${m._id}/body-metrics`, { weightKg: 71.5, heightCm: 172 });
    const res = await get(A.managerToken, `/api/members/${m._id}/progress`);
    expect(res.status).toBe(200);
    expect(res.body.name).toBe('Progress Person');
    expect(Array.isArray(res.body.bodyMetrics)).toBe(true);
    expect((await get(B.adminToken, `/api/members/${m._id}/progress`)).status).toBe(404);
    expect((await get(B.managerToken, `/api/members/${m._id}/progress`)).status).toBe(404);
    expect((await get(A.adminToken, '/api/members/64b000000000000000000000/progress')).status).toBe(404);
    expect((await request(app).get(`/api/members/${m._id}/progress`)).status).toBe(401);
  });

  it('lists one member\'s payments, newest first, only within the gym', async () => {
    const m = await newMember(A, 'Paid Person');
    expect((await post(A.managerToken, '/api/payments', { memberId: m._id, amount: A.plan.price, method: 'cash', status: 'paid' })).status).toBe(201);
    const res = await get(A.adminToken, `/api/payments/member/${m._id}`);
    expect(res.status).toBe(200);
    const rows = Array.isArray(res.body) ? res.body : res.body.items || res.body.payments || [];
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.every((p) => String(p.memberId?._id || p.memberId) === String(m._id))).toBe(true);
    const other = await get(B.adminToken, `/api/payments/member/${m._id}`);
    const otherRows = other.status === 200 ? (Array.isArray(other.body) ? other.body : other.body.items || other.body.payments || []) : [];
    expect([200, 404]).toContain(other.status);
    expect(otherRows).toHaveLength(0);
    expect((await request(app).get(`/api/payments/member/${m._id}`)).status).toBe(401);
  });
});

describe('platform admins', () => {
  const makeAdmin = async () => {
    const email = `${uniq('padm')}@example.com`;
    const res = await post(superAdmin.token, '/api/platform-admins', { name: 'Platform Person', email, phone: '9888800001', password: 'Sturdy-Pass-2468' });
    return { email, body: res.body, status: res.status };
  };

  it('the super-admin renames a platform admin, and can limit them to chosen gyms', async () => {
    const a = await makeAdmin();
    expect(a.status).toBe(201);
    const up = await put(superAdmin.token, `/api/platform-admins/${a.body._id}`, { name: 'Renamed Person', managedTenantIds: [String(A.tenant._id)] });
    expect(up.status).toBe(200);
    expect(up.body.name).toBe('Renamed Person');
    expect(up.body.password).toBeUndefined();
    expect(up.body.managedTenantIds.map(String)).toEqual([String(A.tenant._id)]);
    expect((await put(superAdmin.token, `/api/platform-admins/${a.body._id}`, { managedTenantIds: ['64b000000000000000000000'] })).status).toBe(400);
  });

  it('deactivating a platform admin stops them signing in', async () => {
    const a = await makeAdmin();
    expect((await request(app).post('/api/auth/login').send({ email: a.email, password: 'Sturdy-Pass-2468' })).status).toBe(200);
    expect((await del(superAdmin.token, `/api/platform-admins/${a.body._id}`)).status).toBe(200);
    expect((await request(app).post('/api/auth/login').send({ email: a.email, password: 'Sturdy-Pass-2468' })).status).not.toBe(200);
  });

  it('is for the super-admin alone; gym staff and other platform admins are refused; unknown ids are 404', async () => {
    const a = await makeAdmin();
    const asAdmin = await login(a.email, 'Sturdy-Pass-2468');
    for (const token of [A.adminToken, A.managerToken, A.trainerToken, asAdmin]) {
      expect((await put(token, `/api/platform-admins/${a.body._id}`, { name: 'x' })).status).toBe(403);
      expect((await del(token, `/api/platform-admins/${a.body._id}`)).status).toBe(403);
    }
    expect((await put(superAdmin.token, '/api/platform-admins/64b000000000000000000000', { name: 'x' })).status).toBe(404);
    expect((await del(superAdmin.token, '/api/platform-admins/64b000000000000000000000')).status).toBe(404);
    // A gym owner's record is not a platform admin's, even by id.
    expect((await put(superAdmin.token, `/api/platform-admins/${A.admin._id}`, { name: 'x' })).status).toBe(404);
  });
});

describe('member sign-out', () => {
  it('signing out ends the session: the saved sign-in can no longer be refreshed', async () => {
    const m = await newMember(A, 'Signs Out');
    const access = await post(A.managerToken, `/api/members/${m._id}/app-access`);
    expect(access.status).toBe(200);
    const login1 = await request(app).post('/api/member-auth/login').send({ identifier: access.body.memberCode, password: access.body.password });
    expect(login1.status).toBe(200);
    const cookies = (login1.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');
    const body = login1.body.refreshToken ? { refreshToken: login1.body.refreshToken } : {};
    const send = (path) => request(app).post(path).set('Cookie', cookies).set('X-Requested-With', 'flexhub').send(body);
    expect((await send('/api/member-auth/refresh')).status).toBe(200);
    expect((await send('/api/member-auth/logout')).status).toBe(200);
    expect((await send('/api/member-auth/refresh')).status).toBe(401);
  });
});

describe('branch cards on the owner\'s dashboard', () => {
  it('shows each of this gym\'s branches and none of another gym\'s', async () => {
    const second = await Branch.create({ tenantId: A.tenant._id, name: 'Second Site' });
    const res = await get(A.adminToken, '/api/dashboard/branches');
    expect(res.status).toBe(200);
    const text = JSON.stringify(res.body);
    expect(text).toContain(String(A.branch._id));
    expect(text).toContain(String(second._id));
    expect(text).not.toContain(String(B.branch._id));
    expect((await request(app).get('/api/dashboard/branches')).status).toBe(401);
  });

  it('a trainer does not get the branch cards', async () => {
    expect((await get(A.trainerToken, '/api/dashboard/branches')).status).toBe(403);
  });
});
