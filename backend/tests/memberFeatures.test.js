// Busy times, members' own plans and share codes, renewing from the app, and trainers sending one plan to many.
const { app, request, mongoose, connect, disconnect, seedTenant, createMember, login, auth, PASSWORD } = require('./helpers');
const Tenant = require('../models/Tenant');
const Branch = require('../models/Branch');
const Member = require('../models/Member');
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const MemberPlan = require('../models/MemberPlan');
const MemberPayment = require('../models/MemberPayment');
const MembershipPlan = require('../models/MembershipPlan');
const PlanShare = require('../models/PlanShare');
const RenewalRequest = require('../models/RenewalRequest');
const busy = require('../controllers/busyController').__test;
const { youtubeId } = require('../utils/youtube');
const { withoutVideos, SCHEMAS } = require('../utils/planGenerator');

delete process.env.ANTHROPIC_API_KEY;

const DAY = 86400000;
const HOUR = 3600000;
// Switch names carry their own prefix ("features:peakHours"), under the gym's `features` map.
const ON = { 'features.features:peakHours': true, 'features.features:planSharing': true, 'features.features:memberRenewal': true };
let A; let B; let north; let northManagerToken;
let phone = 9660000000;

const feature = (gym, name, on) => Tenant.updateOne({ _id: gym.tenant._id }, { $set: { [`features.features:${name}`]: on } });
// A member with the app turned on and signed in.
const appMember = async (gym, name, extra = {}, branch = gym.branch) => {
  phone += 1;
  const m = await createMember(gym.adminToken, { branchId: branch._id.toString(), planId: gym.plan._id.toString(), name, phone: String(phone) });
  if (Object.keys(extra).length) await Member.updateOne({ _id: m._id }, extra);
  const access = await request(app).post(`/api/members/${m._id}/app-access`).set(auth(gym.adminToken));
  const signIn = await request(app).post('/api/member-auth/login').send({ identifier: access.body.memberCode, password: access.body.password });
  return { ...m, token: signIn.body.token };
};
// A member who only needs to exist (for visits and counts).
const bareMember = async (gym, name, extra = {}, branch = gym.branch) => {
  phone += 1;
  const m = await createMember(gym.adminToken, { branchId: branch._id.toString(), planId: gym.plan._id.toString(), name, phone: String(phone) });
  if (Object.keys(extra).length) await Member.updateOne({ _id: m._id }, extra);
  return m;
};

const get = (path, token) => request(app).get(path).set(auth(token));
const post = (path, token, body = {}) => request(app).post(path).set(auth(token)).send(body);
const put = (path, token, body = {}) => request(app).put(path).set(auth(token)).send(body);
const del = (path, token) => request(app).delete(path).set(auth(token));

const workout = (title = 'My push day', videoUrl) => ({
  title, summary: '', daysPerWeek: 1,
  days: [{ day: 'Day 1', focus: 'Push', exercises: [{ name: 'Bench press', sets: 3, reps: '8-10', restSec: 90, equipment: 'Barbell', notes: '', ...(videoUrl !== undefined ? { videoUrl } : {}) }] }],
  notes: [],
});
const diet = () => ({ title: 'Simple veg day', summary: '', caloriesTarget: 2000, proteinG: 100, meals: [{ name: 'Lunch', items: ['Dal', 'Rice'], calories: 600 }], tips: [] });

beforeAll(async () => {
  await connect();
  A = await seedTenant('feat');
  B = await seedTenant('feat-other');
  await Tenant.updateOne({ _id: A.tenant._id }, { $set: { ...ON, upiId: 'feat@okbank', maxMembers: 500 } });
  await Tenant.updateOne({ _id: B.tenant._id }, { $set: { ...ON, upiId: 'other@okbank', maxMembers: 500 } });
  north = await Branch.create({ tenantId: A.tenant._id, name: 'feat North' });
  const mgr = await User.create({ name: 'north mgr', email: `north-feat-${Date.now()}@example.com`, phone: '9000000066', password: PASSWORD, role: 'branch-manager', tenantId: A.tenant._id, branchId: north._id });
  northManagerToken = await login(mgr.email);
}, 120000);
afterAll(disconnect);

describe('the switches', () => {
  let me;
  beforeAll(async () => { me = await appMember(A, 'Switch Member'); });
  it.each([
    ['peakHours', () => get('/api/member-app/busy', me.token)],
    ['planSharing', () => get('/api/member-app/my-plans', me.token)],
    ['planSharing', () => post('/api/member-app/shared-plans/preview', me.token, { code: 'AAAAAAAA' })],
    ['memberRenewal', () => get('/api/member-app/renewal', me.token)],
    ['upiPayments', () => get('/api/member-app/renewal', me.token)],
  ])('%s off refuses the request', async (name, call) => {
    await feature(A, name, false);
    try { expect((await call()).status).toBe(403); } finally { await feature(A, name, true); }
  });
  it('busy times also need attendance on', async () => {
    await Tenant.updateOne({ _id: A.tenant._id }, { $set: { 'features.pages:attendance': false } });
    try { expect((await get('/api/member-app/busy', me.token)).status).toBe(403); } finally { await Tenant.updateOne({ _id: A.tenant._id }, { $set: { 'features.pages:attendance': true } }); }
  });
  it('are all off for a gym nobody has switched them on for', async () => {
    const C = await seedTenant('feat-fresh');
    const m = await appMember(C, 'Fresh Member');
    for (const path of ['/api/member-app/busy', '/api/member-app/my-plans', '/api/member-app/renewal']) expect((await get(path, m.token)).status).toBe(403);
  });
});

describe('busy times', () => {
  const MONDAY = new Date('2026-06-15T00:00:00Z'); // a Monday
  const visit = (dayOffset, hourUtc, minutes) => {
    const checkInAt = new Date(MONDAY.getTime() + dayOffset * DAY + hourUtc * HOUR);
    return { checkInAt, checkOutAt: minutes === null ? null : new Date(checkInAt.getTime() + minutes * 60000) };
  };

  it('averages the people present in each hour over the weeks, in the branch\'s own time', () => {
    // 01:00 UTC is 06:30 in India: a 60 minute visit covers half of 06:00 and half of 07:00.
    const since = new Date(MONDAY.getTime()); const now = new Date(MONDAY.getTime() + 28 * DAY);
    const visits = [0, 7, 14, 21].flatMap((d) => [visit(d, 1, 60), visit(d, 1, 60)]);
    const p = busy.pattern(visits, 'Asia/Kolkata', since, now);
    expect(p.grid[1][6]).toBeCloseTo(1, 5); // two people, half the hour, every Monday
    expect(p.grid[1][7]).toBeCloseTo(1, 5);
    expect(p.grid[1][8]).toBe(0);
    expect(p.grid[2][6]).toBe(0);
  });

  it('assumes a normal visit when nobody checked out, and ignores an impossible check-out', () => {
    const since = MONDAY; const now = new Date(MONDAY.getTime() + 7 * DAY);
    const open = busy.pattern([visit(0, 10, null)], 'UTC', since, now);
    expect(open.grid[1][10] + open.grid[1][11]).toBeCloseTo(1.25, 5);
    const forgotten = busy.pattern([visit(0, 10, 11 * 60)], 'UTC', since, now); // checked out eleven hours later
    expect(forgotten.grid[1].reduce((a, b) => a + b, 0)).toBeCloseTo(1.25, 5);
  });

  it('shows the gender split only when enough people are inside that nobody can be picked out', () => {
    const people = (f, m, other = 0) => [...Array(f).fill('female'), ...Array(m).fill('male'), ...Array(other).fill(undefined)];
    expect(busy.genderSplit(people(1, 8))).toBeNull(); // nine inside
    expect(busy.genderSplit(people(2, 12))).toBeNull(); // only two women
    expect(busy.genderSplit(people(12, 2))).toBeNull(); // only two men
    expect(busy.genderSplit(people(3, 3, 6))).toBeNull(); // gender unknown for half
    expect(busy.genderSplit(people(3, 7))).toEqual({ femalePct: 30, malePct: 70 });
    expect(busy.genderSplit(people(4, 9))).toEqual({ femalePct: 30, malePct: 70 }); // rounded: one arrival does not show
    expect(busy.genderSplit(people(3, 40))).toEqual({ femalePct: 10, malePct: 90 }); // never 0 or 100
  });

  describe('for a member', () => {
    let me; let branch; let manager; let crowd;
    const inside = (m, minutesAgo = 10, extra = {}) => Attendance.create({ tenantId: A.tenant._id, branchId: branch._id, memberId: m._id, checkInAt: new Date(Date.now() - minutesAgo * 60000), ...extra });
    const ask = async () => { busy.clearCache(); return (await get('/api/member-app/busy', me.token)).body; };

    beforeAll(async () => {
      branch = await Branch.create({ tenantId: A.tenant._id, name: 'feat Busy', timezone: 'Asia/Kolkata' });
      me = await appMember(A, 'Busy Asker', {}, branch);
      crowd = [];
      for (let i = 0; i < 12; i += 1) crowd.push(await bareMember(A, `Crowd ${i}`, { gender: i < 4 ? 'female' : 'male' }, branch));
    }, 120000);

    it('says there is not enough history rather than guessing', async () => {
      const body = await ask();
      expect(body).toMatchObject({ enoughData: false, days: [], quietest: [], now: { level: null, genderSplit: null } });
    });

    it('gives a week of hours and how busy it is now, without any head count', async () => {
      const past = [];
      for (let week = 1; week <= 3; week += 1) {
        for (const m of crowd) past.push({ tenantId: A.tenant._id, branchId: branch._id, memberId: m._id, checkInAt: new Date(Date.now() - week * 7 * DAY), checkOutAt: new Date(Date.now() - week * 7 * DAY + HOUR) });
      }
      await Attendance.insertMany(past);
      const body = await ask();
      expect(body.enoughData).toBe(true);
      expect(body.days).toHaveLength(7);
      const levels = body.days.flatMap((d) => d.hours.map((h) => h.level));
      expect(Math.max(...levels)).toBe(100);
      expect(body.now.level).toBe('quiet'); // nobody inside
      expect(JSON.stringify(body)).not.toMatch(/count|memberId|Crowd/);
    });

    it('keeps the split hidden until the owner switches it on, and until the gym is busy', async () => {
      for (const m of crowd.slice(0, 11)) await inside(m);
      await inside(crowd[0], 5); // the same person twice is one person
      let body = await ask();
      expect(body.now.level).toBe('busy');
      expect(body.now.genderSplit).toBeNull(); // not switched on

      expect((await put('/api/tenant-settings/gender-split', A.managerToken, { enabled: true })).status).toBe(403);
      expect((await put('/api/tenant-settings/gender-split', A.adminToken, { enabled: 'yes' })).status).toBe(400);
      expect((await put('/api/tenant-settings/gender-split', A.adminToken, { enabled: true })).body).toEqual({ showGenderSplit: true });
      expect((await get('/api/tenant-settings', A.adminToken)).body.showGenderSplit).toBe(true);
      body = await ask();
      expect(body.now.genderSplit).toEqual({ femalePct: 40, malePct: 60 });

      await Attendance.updateMany({ branchId: branch._id, memberId: { $in: crowd.slice(3).map((m) => m._id) }, checkOutAt: null }, { checkOutAt: new Date() });
      body = await ask();
      expect(body.now.genderSplit).toBeNull(); // three inside now
      await put('/api/tenant-settings/gender-split', A.adminToken, { enabled: false });
    });

    it('does not count people who left, who arrived hours ago, or who are at another branch', async () => {
      await Attendance.updateMany({ branchId: branch._id, checkOutAt: null }, { checkOutAt: new Date() });
      await inside(crowd[0], 4 * 60);
      for (const m of crowd) await Attendance.create({ tenantId: A.tenant._id, branchId: A.branch._id, memberId: (await bareMember(A, `Elsewhere ${m._id}`))._id });
      expect((await ask()).now.level).toBe('quiet');
    }, 90000);
  });
});

describe('video links on exercises', () => {
  it('accept the usual YouTube addresses', () => {
    for (const url of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube.com/watch?v=dQw4w9WgXcQ&t=30s', 'https://youtu.be/dQw4w9WgXcQ?si=abc', 'https://m.youtube.com/shorts/dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ']) {
      expect(youtubeId(url)).toBe('dQw4w9WgXcQ');
    }
  });
  it('refuse everything else', () => {
    for (const url of ['https://vimeo.com/123', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'https://evil.example/?u=https://youtu.be/dQw4w9WgXcQ', 'javascript:alert(1)', 'https://user@youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/channel/abc', 'data:text/html,hi', '', null, 42]) {
      expect(youtubeId(url)).toBeNull();
    }
  });
  it('are never taken from a generated plan', () => {
    const plan = SCHEMAS.workout.parse(workout('AI', 'https://youtu.be/dQw4w9WgXcQ'));
    expect(withoutVideos(plan).days[0].exercises[0].videoUrl).toBe('');
  });
  it('are stored in one form on a trainer\'s plan, and a bad one is refused with the reason', async () => {
    const m = await appMember(A, 'Video Member');
    const bad = await post(`/api/members/${m._id}/plans`, A.adminToken, { type: 'workout', content: workout('Bad', 'https://example.com/v') });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toMatch(/YouTube/);
    await post(`/api/members/${m._id}/plans`, A.adminToken, { type: 'workout', content: workout('Good', 'https://youtu.be/dQw4w9WgXcQ?si=x') });
    const seen = (await get('/api/member-app/plans', m.token)).body.assignedWorkout;
    expect(seen.content.days[0].exercises[0].videoUrl).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });
});

describe('a member\'s own plans and share codes', () => {
  let ria; let dev; let outsider; let planId; let code;
  beforeAll(async () => {
    ria = await appMember(A, 'Ria Sharma', { healthNotes: 'asthma' });
    dev = await appMember(A, 'Dev Rao', {}, north);
    outsider = await appMember(B, 'Outsider');
  }, 90000);

  it('writes, changes and lists a plan', async () => {
    const made = await post('/api/member-app/my-plans', ria.token, { type: 'workout', content: workout('Ria push', 'youtu.be/dQw4w9WgXcQ') });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ type: 'workout', source: 'member', share: null });
    expect(made.body.content.disclaimer).toMatch(/not medical advice/);
    planId = made.body._id;
    const changed = await put(`/api/member-app/my-plans/${planId}`, ria.token, { content: { ...workout('Ria push 2'), disclaimer: 'none' } });
    expect(changed.body.content.title).toBe('Ria push 2');
    expect(changed.body.content.disclaimer).toMatch(/not medical advice/); // cannot be removed
    await post('/api/member-app/my-plans', ria.token, { type: 'diet', content: diet() });
    expect((await get('/api/member-app/my-plans', ria.token)).body.plans.map((p) => p.content.title).sort()).toEqual(['Ria push 2', 'Simple veg day']);
  });

  it('refuses a broken plan', async () => {
    expect((await post('/api/member-app/my-plans', ria.token, { type: 'workout', content: { title: 'empty' } })).status).toBe(400);
    expect((await post('/api/member-app/my-plans', ria.token, { type: 'song', content: workout() })).status).toBe(400);
  });

  it('leaves the generated and trainer shelves as they were', async () => {
    const shelves = (await get('/api/member-app/plans', ria.token)).body;
    expect(shelves.workout).toBeNull();
    await post('/api/member-app/plans/generate', ria.token, { type: 'workout' });
    const after = (await get('/api/member-app/plans', ria.token)).body;
    expect(after.workout.source).toBe('rules');
    expect((await get('/api/member-app/my-plans', ria.token)).body.plans).toHaveLength(2);
  });

  it('cannot share a generated plan, which can mention their health, or a trainer\'s plan', async () => {
    const generated = (await get('/api/member-app/plans', ria.token)).body.workout;
    const staff = (await post(`/api/members/${ria._id}/plans`, A.adminToken, { type: 'workout', content: workout('For Ria only') })).body;
    for (const id of [generated._id, staff._id]) {
      expect((await post(`/api/member-app/my-plans/${id}/share`, ria.token)).status).toBe(404);
      expect((await put(`/api/member-app/my-plans/${id}`, ria.token, { content: workout() })).status).toBe(404);
      expect((await del(`/api/member-app/my-plans/${id}`, ria.token)).status).toBe(404);
    }
  });

  it('shares with a code that another member of the gym can preview and save', async () => {
    const shared = await post(`/api/member-app/my-plans/${planId}/share`, ria.token);
    expect(shared.status).toBe(201);
    code = shared.body.code;
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect((await post(`/api/member-app/my-plans/${planId}/share`, ria.token)).body.code).toBe(code); // the same one again

    const seen = await post('/api/member-app/shared-plans/preview', dev.token, { code: ` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} ` });
    expect(seen.body).toMatchObject({ type: 'workout', sharedByName: 'Ria', mine: false });
    expect(JSON.stringify(seen.body)).not.toMatch(/Sharma|asthma|memberId/);

    const saved = await post('/api/member-app/shared-plans/save', dev.token, { code });
    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({ source: 'shared', sharedByName: 'Ria' });
    const again = await post('/api/member-app/shared-plans/save', dev.token, { code });
    expect(again.body._id).toBe(saved.body._id);
    expect((await get('/api/member-app/my-plans', dev.token)).body.plans).toHaveLength(1);
  });

  it('gives the saved copy its own life', async () => {
    await put(`/api/member-app/my-plans/${planId}`, ria.token, { content: workout('Ria changed it') });
    expect((await post('/api/member-app/shared-plans/preview', dev.token, { code })).body.content.title).toBe('Ria push 2'); // what was shared
    await post(`/api/member-app/my-plans/${planId}/share`, ria.token); // shared again: the code now shows the new version
    expect((await post('/api/member-app/shared-plans/preview', dev.token, { code })).body.content.title).toBe('Ria changed it');
    expect((await get('/api/member-app/my-plans', dev.token)).body.plans[0].content.title).toBe('Ria push 2');
  });

  it('does not work in another gym, for the owner of the plan, after it expires, or once stopped', async () => {
    expect((await post('/api/member-app/shared-plans/preview', outsider.token, { code })).status).toBe(404);
    expect((await post('/api/member-app/shared-plans/save', outsider.token, { code })).status).toBe(404);
    expect((await post('/api/member-app/shared-plans/save', ria.token, { code })).status).toBe(400);
    for (const bad of ['', 'ABC', { $ne: null }, 'ZZZZZZZZ']) expect((await post('/api/member-app/shared-plans/preview', dev.token, { code: bad })).status).toBe(404);
    await PlanShare.updateOne({ code }, { expiresAt: new Date(Date.now() - 1000) });
    expect((await post('/api/member-app/shared-plans/preview', dev.token, { code })).status).toBe(404);
    await PlanShare.updateOne({ code }, { expiresAt: new Date(Date.now() + DAY) });
    expect((await del(`/api/member-app/my-plans/${planId}/share`, dev.token)).status).toBe(404); // not theirs to stop
    await del(`/api/member-app/my-plans/${planId}/share`, ria.token);
    expect((await post('/api/member-app/shared-plans/preview', dev.token, { code })).status).toBe(404);
  });

  it('deleting a plan ends its code', async () => {
    const c = (await post(`/api/member-app/my-plans/${planId}/share`, ria.token)).body.code;
    await del(`/api/member-app/my-plans/${planId}`, ria.token);
    expect((await post('/api/member-app/shared-plans/preview', dev.token, { code: c })).status).toBe(404);
    expect((await get('/api/member-app/my-plans', ria.token)).body.plans.map((p) => p.type)).toEqual(['diet']);
  });

  it('has a limit on how many a member keeps', async () => {
    const m = await appMember(A, 'Hoarder');
    await MemberPlan.insertMany(Array.from({ length: 30 }, () => ({ tenantId: A.tenant._id, branchId: A.branch._id, memberId: m._id, type: 'workout', source: 'member', content: workout() })));
    const res = await post('/api/member-app/my-plans', m.token, { type: 'workout', content: workout() });
    expect(res.status).toBe(409);
  });

  it('takes the shares with it when a member deletes their account', async () => {
    const m = await appMember(A, 'Leaver');
    const p = (await post('/api/member-app/my-plans', m.token, { type: 'diet', content: diet() })).body;
    const c = (await post(`/api/member-app/my-plans/${p._id}/share`, m.token)).body.code;
    const gone = await request(app).delete('/api/member-app/me').set(auth(m.token)).send({ password: 'wrong' });
    if (gone.status !== 200) {
      const access = await post(`/api/members/${m._id}/app-access`, A.adminToken);
      const t = (await request(app).post('/api/member-auth/login').send({ identifier: access.body.memberCode, password: access.body.password })).body.token;
      expect((await request(app).delete('/api/member-app/me').set(auth(t)).send({ password: access.body.password })).status).toBe(200);
    }
    expect((await post('/api/member-app/shared-plans/preview', dev.token, { code: c })).status).toBe(404);
  });
});

describe('renewing from the member app', () => {
  let me; let other; let northie; let utr = 400000000000;
  const nextUtr = () => String((utr += 1));
  const submit = (m, over = {}) => post('/api/member-app/renewal', m.token, { membershipPlanId: A.plan._id.toString(), utr: nextUtr(), ...over });
  const waiting = async (token = A.adminToken) => (await get('/api/renewal-requests', token)).body.requests;
  const endOf = async (m) => (await Member.findById(m._id)).membershipEnd;

  beforeAll(async () => {
    me = await appMember(A, 'Renewer');
    other = await appMember(A, 'Second Renewer');
    northie = await appMember(A, 'North Renewer', {}, north);
  }, 90000);
  afterEach(async () => { await RenewalRequest.updateMany({ status: 'awaiting_confirmation' }, { status: 'cancelled' }); });

  it('offers the branch\'s plans with a payment link for the exact price', async () => {
    const hidden = await MembershipPlan.create({ tenantId: A.tenant._id, name: 'North only', durationUnit: 'monthly', price: 500, branchIds: [north._id] });
    const free = await MembershipPlan.create({ tenantId: A.tenant._id, name: 'Free trial', durationUnit: 'monthly', price: 0 });
    const res = await get('/api/member-app/renewal', me.token);
    expect(res.status).toBe(200);
    expect(res.body.account).toEqual({ upiId: 'feat@okbank', payeeName: 'feat Gym' });
    expect(res.body.plans.map((p) => p.name)).toEqual(['Monthly']);
    expect(res.body.plans[0].upiLink).toMatch(/^upi:\/\/pay\?pa=feat%40okbank&pn=feat%20Gym&am=1000\.00&cu=INR&tn=Renewal%20/);
    expect(res.body.request).toBeNull();
    await Promise.all([hidden.deleteOne(), free.deleteOne()]);
  });

  it('changes nothing until staff confirm, then extends once and records the money', async () => {
    const before = await endOf(me);
    const res = await submit(me, { amount: 1 }); // the price is the server's business
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'awaiting_confirmation', amount: 1000, planName: 'Monthly' });
    expect(await endOf(me)).toEqual(before);
    expect((await get('/api/dashboard/alerts', A.adminToken)).body.pendingRenewals).toBe(1);

    const [row] = await waiting();
    expect(row).toMatchObject({ amount: 1000, upiId: 'feat@okbank', member: { name: 'Renewer' } });
    const [one, two] = await Promise.all([post(`/api/renewal-requests/${row._id}/confirm`, A.adminToken), post(`/api/renewal-requests/${row._id}/confirm`, A.managerToken)]);
    expect([one.status, two.status].sort()).toEqual([200, 409]);
    const after = await endOf(me);
    expect(after.getTime()).toBeGreaterThan(new Date(before).getTime() + 27 * DAY);
    expect(after.getTime()).toBeLessThan(new Date(before).getTime() + 32 * DAY);
    const payments = await MemberPayment.find({ memberId: me._id, gatewayRef: res.body.utr });
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ amount: 1000, method: 'upi', status: 'paid', upiId: 'feat@okbank' });
    expect((await get('/api/member-app/renewal', me.token)).body.request.status).toBe('confirmed');
    expect((await get('/api/dashboard/alerts', A.adminToken)).body.pendingRenewals).toBe(0);

    // the same payment cannot be offered twice, by anyone
    expect((await submit(other, { utr: res.body.utr })).status).toBe(409);
    expect((await submit(me, { utr: res.body.utr })).status).toBe(409);
  });

  it('never takes away days already paid for, even when the member picks another plan', async () => {
    const yearly = await MembershipPlan.create({ tenantId: A.tenant._id, name: 'Yearly', durationUnit: 'yearly', price: 9000 });
    const monthly = A.plan._id.toString();
    await Member.updateOne({ _id: me._id }, { membershipPlanId: yearly._id, membershipEnd: new Date(Date.now() + 200 * DAY), membershipStatus: 'active' });
    const offered = (await get('/api/member-app/renewal', me.token)).body.plans.find((p) => p._id === monthly);
    expect(new Date(offered.newEnd).getTime()).toBeGreaterThan(Date.now() + 227 * DAY);
    const r = (await submit(me, { membershipPlanId: monthly })).body;
    await post(`/api/renewal-requests/${r._id}/confirm`, A.adminToken);
    const after = await Member.findById(me._id);
    expect(String(after.membershipPlanId)).toBe(monthly);
    expect(after.membershipEnd.getTime()).toBeGreaterThan(Date.now() + 227 * DAY);
    // the front desk still treats a change of plan as a correction that starts today
    await post(`/api/members/${me._id}/renew`, A.adminToken, { membershipPlanId: yearly._id.toString() });
    await post(`/api/members/${me._id}/renew`, A.adminToken, { membershipPlanId: monthly });
    expect((await endOf(me)).getTime()).toBeLessThan(Date.now() + 33 * DAY);
    await yearly.deleteOne();
  });

  it('keeps one waiting request per member, and one use of a transaction number', async () => {
    const first = await submit(me);
    const second = await submit(me);
    expect([first.status, second.status]).toEqual([201, 409]);
    expect(second.body.message).toMatch(/still waiting/);
    const stolen = await submit(other, { utr: first.body.utr });
    expect(stolen.status).toBe(409);
    expect(stolen.body.message).toMatch(/already been used/);
  });

  it('refuses a transaction number already in the payments book', async () => {
    const used = nextUtr();
    await MemberPayment.create({ tenantId: A.tenant._id, branchId: A.branch._id, memberId: other._id, amount: 10, method: 'upi', status: 'paid', gatewayRef: used, invoiceNumber: `T-${used}` });
    expect((await submit(me, { utr: used })).status).toBe(409);
  });

  it('refuses a wrong number, a plan from elsewhere, and a gym with no UPI ID', async () => {
    for (const bad of ['123', 'abcdefghijkl', '1234567890123', undefined]) expect((await submit(me, { utr: bad })).status).toBe(400);
    expect((await submit(me, { membershipPlanId: B.plan._id.toString() })).status).toBe(400);
    await Tenant.updateOne({ _id: A.tenant._id }, { upiId: '' });
    try {
      expect((await get('/api/member-app/renewal', me.token)).body.account).toBeNull();
      expect((await submit(me)).status).toBe(409);
    } finally { await Tenant.updateOne({ _id: A.tenant._id }, { upiId: 'feat@okbank' }); }
  });

  it('can be withdrawn by the member, and rejected by staff with a reason the member sees', async () => {
    const mine = (await submit(me)).body;
    expect((await del(`/api/member-app/renewal/${mine._id}`, other.token)).status).toBe(404);
    expect((await del(`/api/member-app/renewal/${mine._id}`, me.token)).body.status).toBe('cancelled');
    expect((await post(`/api/renewal-requests/${mine._id}/confirm`, A.adminToken)).status).toBe(409);

    const next = (await submit(me, { utr: mine.utr })).body; // a withdrawn number may be sent again
    expect(next.status).toBe('awaiting_confirmation');
    expect((await post(`/api/renewal-requests/${next._id}/reject`, A.adminToken, {})).status).toBe(400);
    expect((await post(`/api/renewal-requests/${next._id}/reject`, A.adminToken, { reason: 'Money not received' })).status).toBe(200);
    expect((await get('/api/member-app/renewal', me.token)).body.request).toMatchObject({ status: 'rejected', reason: 'Money not received' });
  });

  it('keeps each branch manager to their own branch, and other gyms out', async () => {
    const r = (await submit(northie)).body;
    expect((await waiting(A.managerToken)).map((x) => x._id)).not.toContain(r._id);
    expect((await waiting(northManagerToken)).map((x) => x._id)).toContain(r._id);
    expect((await waiting(B.adminToken))).toEqual([]);
    for (const token of [A.managerToken, B.adminToken]) {
      expect((await post(`/api/renewal-requests/${r._id}/confirm`, token)).status).toBe(404);
      expect((await post(`/api/renewal-requests/${r._id}/reject`, token, { reason: 'x' })).status).toBe(404);
    }
    expect((await get('/api/renewal-requests', A.trainerToken)).status).toBe(403);
    expect((await get('/api/renewal-requests', me.token)).status).toBe(403);
    expect((await post('/api/renewal-requests/not-an-id/confirm', A.adminToken)).status).toBe(404);
  });

  it('leaves the request waiting if it cannot be completed', async () => {
    const temp = await MembershipPlan.create({ tenantId: A.tenant._id, name: 'Short lived', durationUnit: 'monthly', price: 900 });
    const r = (await submit(me, { membershipPlanId: temp._id.toString() })).body;
    await temp.deleteOne();
    const res = await post(`/api/renewal-requests/${r._id}/confirm`, A.adminToken);
    expect(res.status).toBe(409);
    expect((await RenewalRequest.findById(r._id)).status).toBe('awaiting_confirmation');
  });
});

describe('one plan to many members', () => {
  let mine; let second; let unassigned; let elsewhere;
  beforeAll(async () => {
    const trainer = { assignedTrainerId: A.trainer._id };
    mine = await appMember(A, 'Anu Trainee', { ...trainer, fitnessGoal: 'build_muscle', dietPreference: 'veg' });
    second = await bareMember(A, 'Bala Trainee', { ...trainer, fitnessGoal: 'lose_fat', dietPreference: 'veg' });
    unassigned = await bareMember(A, 'Chitra Unassigned', { fitnessGoal: 'build_muscle' });
    elsewhere = await bareMember(B, 'Other gym member');
  }, 90000);

  it('lets a trainer record a body type, which the member never sees', async () => {
    expect((await put(`/api/members/${mine._id}/body-type`, A.trainerToken, { bodyType: 'lean' })).body.bodyType).toBe('lean');
    expect((await put(`/api/members/${mine._id}/body-type`, A.trainerToken, { bodyType: 'round' })).status).toBe(400);
    expect((await put(`/api/members/${unassigned._id}/body-type`, A.trainerToken, { bodyType: 'lean' })).status).toBe(404);
    expect((await put(`/api/members/${mine._id}/body-type`, mine.token, { bodyType: 'lean' })).status).toBe(403);
    for (const path of ['/api/member-app/me', '/api/member-auth/me', '/api/members/me']) {
      const res = await get(path, mine.token);
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toMatch(/bodyType|"lean"/);
    }
  });

  it('lists the members a trainer may send to, narrowed by what they pick', async () => {
    const names = async (query, token = A.trainerToken) => (await get(`/api/members/plan-audience${query}`, token)).body.members.map((m) => m.name);
    expect(await names('')).toEqual(['Anu Trainee', 'Bala Trainee']);
    expect(await names('?bodyType=lean')).toEqual(['Anu Trainee']);
    expect(await names('?bodyType=unset')).toEqual(['Bala Trainee']);
    expect(await names('?goal=lose_fat&diet=veg')).toEqual(['Bala Trainee']);
    expect(await names('?goal=build_muscle', A.adminToken)).toEqual(expect.arrayContaining(['Anu Trainee', 'Chitra Unassigned']));
    expect((await get('/api/members/plan-audience?bodyType[$ne]=x', A.trainerToken)).status).toBe(400);
    expect((await get('/api/members/plan-audience', mine.token)).status).toBe(403);
  });

  it('gives each chosen member their own copy', async () => {
    const res = await post('/api/members/plans/bulk', A.trainerToken, { type: 'workout', content: workout('Group strength', 'https://youtu.be/dQw4w9WgXcQ'), memberIds: [mine._id, second._id, mine._id] });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ sent: 2 });
    expect(await MemberPlan.countDocuments({ source: 'staff', 'content.title': 'Group strength' })).toBe(2);
    expect((await get('/api/member-app/plans', mine.token)).body.assignedWorkout.content.title).toBe('Group strength');
  });

  it('sends to nobody if any one of them is not theirs', async () => {
    for (const outsiderId of [unassigned._id, elsewhere._id, new mongoose.Types.ObjectId().toString()]) {
      const res = await post('/api/members/plans/bulk', A.trainerToken, { type: 'workout', content: workout('Should not arrive'), memberIds: [mine._id, outsiderId] });
      expect(res.status).toBe(400);
    }
    expect(await MemberPlan.countDocuments({ 'content.title': 'Should not arrive' })).toBe(0);
  });

  it('checks the plan and the list', async () => {
    const send = (over) => post('/api/members/plans/bulk', A.trainerToken, { type: 'workout', content: workout(), memberIds: [mine._id], ...over });
    expect((await send({ memberIds: [] })).status).toBe(400);
    expect((await send({ memberIds: ['x'] })).status).toBe(400);
    expect((await send({ memberIds: Array.from({ length: 201 }, () => new mongoose.Types.ObjectId().toString()) })).status).toBe(400);
    expect((await send({ content: { title: '' } })).status).toBe(400);
    expect((await post('/api/members/plans/bulk', mine.token, {})).status).toBe(403);
  });
});
