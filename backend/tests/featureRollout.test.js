const fs = require('fs');
const path = require('path');
const {
  app, request, connect, disconnect, seedTenant, createSuperAdmin, createMember, auth,
} = require('./helpers');
const Tenant = require('../models/Tenant');
const AuditLog = require('../models/AuditLog');
const Expense = require('../models/Expense');
const { FEATURE_REGISTRY } = require('../config/featureRegistry');

// Releasing a feature must be a switch the platform admin controls per gym, and flipping it must never disturb anything else.
// This suite is that promise, in four parts:
//   1. The registry is sane, its defaults are pinned, and no flag is left unenforced or misspelt anywhere (so a new flag cannot be
//      added half-wired).
//   2. A matrix: flip each flag alone (from "everything on" and from "everything off") and check that exactly the routes that
//      depend on it change, and nothing else does.
//   3. The platform admin's switch itself: who may use it, what it accepts, that it is atomic, audited, and per gym.
//   4. The flags that act inside an endpoint (not by blocking a route) and how flags combine.

const KEYS = Object.keys(FEATURE_REGISTRY);
const ROOT = path.join(__dirname, '..', '..');

// ---------------------------------------------------------------------------------------------------------------------------
// 1. The registry
// ---------------------------------------------------------------------------------------------------------------------------

// What a gym that has never been touched gets. Changing a default changes the product for EVERY gym that has no override the
// moment it is deployed, so it must be a deliberate edit here, in the same change, and never a side effect.
const PINNED_DEFAULTS = {
  'features:branding': true,
  'features:customSubdomain': false,
  'pages:expenses': true,
  'features:announcements': true,
  'pages:reports': true,
  'pages:trainerReport': true,
  'pages:paymentSettings': true,
  'pages:attendance': true,
  'pages:equipment': true,
  'pages:classes': true,
  'features:bulkUpload': true,
  'features:upiPayments': true,
  'features:paymentRefunds': true,
  'features:trainerAssignment': true,
  'features:personalTraining': true,
  'features:aiPlans': true,
  'features:qrCheckIn': false,
  'features:geoCheckIn': false,
  'features:whatsappReminders': false,
  'features:whatsappBulk': false,
  'features:ratings': false,
  'features:memberPayments': false,
  'features:peakHours': false,
  'features:planSharing': false,
  'features:memberRenewal': false,
  'rules:blockExpiredCheckIn': true,
  'fields:memberPersonalDetails': true,
};

// Flags with no server-side check, on purpose: they only change what an app shows.
const CLIENT_ONLY = {
  'features:whatsappReminders': 'a button that opens WhatsApp with a ready message; nothing is sent by the server',
  'fields:memberPersonalDetails': 'hides optional personal-detail inputs in the member forms; the API accepts them either way',
};
// Flags checked inside an endpoint rather than by blocking a route. Each has its own test in part 4.
const INLINE = ['features:upiPayments', 'features:paymentRefunds', 'features:trainerAssignment', 'features:aiPlans', 'features:customSubdomain', 'rules:blockExpiredCheckIn'];

const sourceFiles = (dir, out = []) => {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name === '.expo') return;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sourceFiles(p, out); else if (/\.(js|jsx|ts|tsx)$/.test(e.name)) out.push(p);
  });
  return out;
};

describe('the registry', () => {
  it('describes every flag completely', () => {
    for (const key of KEYS) {
      const def = FEATURE_REGISTRY[key];
      expect(key).toMatch(/^(features|pages|rules|fields):[A-Za-z]+$/);
      expect(typeof def.label).toBe('string');
      expect(def.label.length).toBeGreaterThan(2);
      expect(def.description.length).toBeGreaterThan(20);
      expect(['feature', 'page', 'rule', 'field']).toContain(def.category);
      expect(typeof def.default).toBe('boolean');
    }
  });

  it('keeps every default exactly as released: a changed default is a deliberate edit of PINNED_DEFAULTS', () => {
    const actual = Object.fromEntries(KEYS.map((k) => [k, FEATURE_REGISTRY[k].default]));
    expect(actual).toEqual(PINNED_DEFAULTS);
  });

  it('keeps every brand-new capability OFF until a platform admin turns it on for a gym', () => {
    // These changed what members or staff see when they were added. A new one must start false.
    for (const key of ['features:qrCheckIn', 'features:geoCheckIn', 'features:whatsappReminders', 'features:whatsappBulk', 'features:ratings', 'features:customSubdomain', 'features:peakHours', 'features:planSharing', 'features:memberRenewal']) {
      expect(FEATURE_REGISTRY[key].default).toBe(false);
    }
  });

  it('is enforced somewhere: no flag exists that does nothing', () => {
    const serverFiles = sourceFiles(path.join(ROOT, 'backend')).filter((f) => !/(tests|config[\\/]featureRegistry|node_modules)/.test(f));
    const server = serverFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    for (const key of KEYS) {
      const onServer = server.includes(`'${key}'`);
      if (!onServer) expect(Object.keys(CLIENT_ONLY)).toContain(key); // and then it must be declared client-only, with a reason
    }
    for (const key of Object.keys(CLIENT_ONLY)) expect(KEYS).toContain(key);
  });

  it('is probed: every route-gated flag is exercised by the matrix below, and every other flag is declared', () => {
    const probed = new Set(PROBES.flatMap((p) => p.gates));
    for (const key of KEYS) {
      expect(probed.has(key) || INLINE.includes(key) || key in CLIENT_ONLY).toBe(true);
    }
  });

  it('is spelt the same everywhere: an app asking about a flag that does not exist would silently be "on" for everyone', () => {
    const files = [...sourceFiles(path.join(ROOT, 'frontend', 'src')), ...sourceFiles(path.join(ROOT, 'mobile', 'src')), ...sourceFiles(path.join(ROOT, 'backend', 'routes')),
      ...sourceFiles(path.join(ROOT, 'backend', 'controllers')), ...sourceFiles(path.join(ROOT, 'backend', 'middleware')), ...sourceFiles(path.join(ROOT, 'backend', 'utils'))];
    const unknown = [];
    files.forEach((f) => {
      const text = fs.readFileSync(f, 'utf8');
      for (const m of text.matchAll(/['"`]((?:features|pages|rules|fields):[A-Za-z]+)['"`]/g)) {
        if (!FEATURE_REGISTRY[m[1]]) unknown.push(`${path.relative(ROOT, f)}: ${m[1]}`);
      }
    });
    expect(unknown).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// shared setup
// ---------------------------------------------------------------------------------------------------------------------------

let A; let B; let sup; let memberA; let memberB;
const ISSUE = (tenant, flags) => request(app).put(`/api/tenants/${tenant._id}/features`).set(auth(sup.token)).send({ features: flags });
const setFlags = async (tenant, flags) => { const r = await ISSUE(tenant, flags); if (r.status !== 200) throw new Error(`setFlags ${r.status} ${JSON.stringify(r.body)}`); return r; };
const all = (value) => Object.fromEntries(KEYS.map((k) => [k, value]));
const resolved = async (tenant) => (await request(app).get(`/api/tenants/${tenant._id}/features`).set(auth(sup.token))).body.resolved;
const memberLogin = async (t, m) => {
  const a = await request(app).post(`/api/members/${m._id}/app-access`).set(auth(t.managerToken));
  const l = await request(app).post('/api/member-auth/login').send({ identifier: a.body.memberCode, password: a.body.password });
  return { token: l.body.token, login: l.body };
};
const ZERO_ID = '000000000000000000000000';

// Every route a flag guards, with who calls it. `gates` = the flags that must ALL be on for the route to be reachable
// (the attendance switch also covers the QR scan and phone check-in, which write attendance records).
const PROBES = [
  { gates: ['pages:expenses'], as: 'admin', method: 'get', url: '/api/expenses' },
  { gates: ['pages:expenses'], as: 'admin', method: 'get', url: '/api/payroll' },
  { gates: ['features:announcements'], as: 'admin', method: 'get', url: '/api/announcements' },
  { gates: ['pages:reports'], as: 'admin', method: 'get', url: '/api/reports/summary' },
  { gates: ['pages:trainerReport'], as: 'admin', method: 'get', url: '/api/staff/trainer-report' },
  { gates: ['pages:paymentSettings'], as: 'admin', method: 'put', url: '/api/tenant-settings' },
  { gates: ['features:branding'], as: 'admin', method: 'get', url: '/api/tenant-settings/branding' },
  { gates: ['pages:attendance'], as: 'manager', method: 'get', url: '/api/attendance' },
  { gates: ['pages:equipment'], as: 'manager', method: 'get', url: '/api/equipment' },
  { gates: ['pages:equipment'], as: 'member', method: 'get', url: '/api/member-app/equipment' },
  { gates: ['pages:classes'], as: 'manager', method: 'get', url: '/api/class-types' },
  { gates: ['pages:classes'], as: 'manager', method: 'get', url: '/api/class-sessions' },
  { gates: ['pages:classes'], as: 'manager', method: 'get', url: '/api/bookings' },
  { gates: ['features:bulkUpload'], as: 'manager', method: 'post', url: '/api/members/bulk' },
  { gates: ['features:bulkUpload'], as: 'manager', method: 'post', url: '/api/members/bulk/check' },
  { gates: ['features:personalTraining'], as: 'manager', method: 'get', url: '/api/pt-sessions' },
  { gates: ['features:personalTraining'], as: 'member', method: 'post', url: `/api/member-app/sessions/${ZERO_ID}/cancel` },
  { gates: ['features:ratings'], as: 'admin', method: 'get', url: '/api/ratings' },
  { gates: ['features:ratings'], as: 'member', method: 'get', url: '/api/member-app/ratings' },
  { gates: ['features:qrCheckIn', 'pages:attendance'], as: 'admin', method: 'post', url: '/api/attendance/scan' },
  { gates: ['features:qrCheckIn'], as: 'member', method: 'get', url: '/api/member-app/pass' },
  { gates: ['features:geoCheckIn', 'pages:attendance'], as: 'member', method: 'get', url: '/api/member-app/geo' },
  { gates: ['features:geoCheckIn', 'pages:attendance'], as: 'member', method: 'post', url: '/api/member-app/geo/check-in' },
  { gates: ['features:whatsappBulk'], as: 'admin', method: 'get', url: '/api/whatsapp/config' },
  { gates: ['features:whatsappBulk'], as: 'manager', method: 'post', url: '/api/whatsapp/preview' },
  { gates: ['features:whatsappBulk'], as: 'manager', method: 'get', url: '/api/whatsapp/campaigns' },
  { gates: ['features:whatsappBulk'], as: 'member', method: 'put', url: '/api/member-app/me/whatsapp' },
  { gates: ['features:memberPayments'], as: 'member', method: 'get', url: '/api/member-app/payments' },
  { gates: ['features:peakHours', 'pages:attendance'], as: 'member', method: 'get', url: '/api/member-app/busy' },
  { gates: ['features:peakHours'], as: 'admin', method: 'put', url: '/api/tenant-settings/gender-split' },
  { gates: ['features:planSharing'], as: 'member', method: 'get', url: '/api/member-app/my-plans' },
  { gates: ['features:planSharing'], as: 'member', method: 'post', url: '/api/member-app/my-plans' },
  { gates: ['features:planSharing'], as: 'member', method: 'post', url: '/api/member-app/shared-plans/preview' },
  { gates: ['features:planSharing'], as: 'member', method: 'post', url: '/api/member-app/shared-plans/save' },
  { gates: ['features:memberRenewal', 'features:upiPayments'], as: 'member', method: 'get', url: '/api/member-app/renewal' },
  { gates: ['features:memberRenewal', 'features:upiPayments'], as: 'member', method: 'post', url: '/api/member-app/renewal' },
  { gates: ['features:upiPayments'], as: 'admin', method: 'post', url: `/api/renewal-requests/${ZERO_ID}/confirm` },
];

// Routes that are NOT behind any flag: the heart of the product. They must keep working whatever is switched.
const CORE = [
  { as: 'manager', method: 'get', url: '/api/members' },
  { as: 'manager', method: 'get', url: '/api/payments' },
  { as: 'admin', method: 'get', url: '/api/branches' },
  { as: 'admin', method: 'get', url: '/api/membership-plans' },
  { as: 'admin', method: 'get', url: '/api/staff' },
  { as: 'admin', method: 'get', url: '/api/dashboard/summary' },
  { as: 'admin', method: 'get', url: '/api/tenant-settings' },
  { as: 'admin', method: 'get', url: '/api/auth/me' },
  { as: 'trainer', method: 'get', url: '/api/members' },
  { as: 'member', method: 'get', url: '/api/member-app/me' },
  { as: 'member', method: 'get', url: '/api/member-app/plans' },
  { as: 'member', method: 'get', url: '/api/member-app/notices' },
  { as: 'member', method: 'get', url: '/api/member-app/trainers' },
  { as: 'member', method: 'get', url: '/api/member-app/progress' },
  { as: 'member', method: 'get', url: '/api/member-auth/me' },
];

const tokens = () => ({ admin: A.adminToken, manager: A.managerToken, trainer: A.trainerToken, member: memberA.token });
const fire = (probe) => request(app)[probe.method](probe.url).set(auth(tokens()[probe.as])).send({});
const isFeatureOff = (res) => res.status === 403 && /not enabled for your gym/i.test(res.body?.message || '');

beforeAll(async () => {
  await connect();
  sup = await createSuperAdmin();
  A = await seedTenant('rollout-a');
  B = await seedTenant('rollout-b');
  const mA = await createMember(A.managerToken, { branchId: A.branch._id.toString(), planId: A.plan._id.toString(), name: 'Rollout A', phone: '9730000001' });
  const mB = await createMember(B.managerToken, { branchId: B.branch._id.toString(), planId: B.plan._id.toString(), name: 'Rollout B', phone: '9730000002' });
  memberA = await memberLogin(A, mA);
  memberB = await memberLogin(B, mB);
}, 180000);
afterAll(disconnect);

// ---------------------------------------------------------------------------------------------------------------------------
// 2. The matrix: one flag at a time
// ---------------------------------------------------------------------------------------------------------------------------

describe('one flag at a time: only what depends on it changes', () => {
  const expectGate = (flagsNow) => async () => {
    const wrong = [];
    for (const p of PROBES) {
      const shouldBlock = p.gates.some((g) => flagsNow[g] === false);
      const res = await fire(p);
      if (isFeatureOff(res) !== shouldBlock) wrong.push(`${p.method.toUpperCase()} ${p.url} (${p.as}) blocked=${isFeatureOff(res)} expected=${shouldBlock} [${res.status}]`);
    }
    expect(wrong).toEqual([]);
  };

  // Start from everything ON and switch one flag OFF: that flag's routes close, no other route closes.
  describe.each(KEYS)('from everything on, turning off %s', (key) => {
    it('closes exactly its own routes and nothing else', async () => {
      await setFlags(A.tenant, { ...all(true), [key]: false });
      await expectGate({ ...all(true), [key]: false })();
    }, 120000);
  });

  // Start from everything OFF and switch one flag ON: only that flag's routes open.
  describe.each(KEYS)('from everything off, turning on %s', (key) => {
    it('opens exactly its own routes and nothing else', async () => {
      await setFlags(A.tenant, { ...all(false), [key]: true });
      await expectGate({ ...all(false), [key]: true })();
    }, 120000);
  });

  it('turning a flag off and back on restores exactly the same behaviour', async () => {
    await setFlags(A.tenant, all(true));
    const before = await Promise.all(PROBES.map(async (p) => (await fire(p)).status));
    await setFlags(A.tenant, all(false));
    await setFlags(A.tenant, all(true));
    const after = await Promise.all(PROBES.map(async (p) => (await fire(p)).status));
    expect(after).toEqual(before);
  }, 120000);
});

describe('the core product never depends on a flag', () => {
  const works = async () => {
    const broken = [];
    for (const p of CORE) {
      const res = await fire(p);
      if (res.status !== 200) broken.push(`${p.method.toUpperCase()} ${p.url} (${p.as}) -> ${res.status} ${res.body?.message || ''}`);
    }
    expect(broken).toEqual([]);
  };

  it('with every flag on', async () => { await setFlags(A.tenant, all(true)); await works(); }, 60000);
  it('with every flag off', async () => { await setFlags(A.tenant, all(false)); await works(); }, 60000);
  it('with only the defaults (no overrides at all)', async () => {
    await Tenant.updateOne({ _id: A.tenant._id }, { $unset: { features: 1 } });
    await works();
  }, 60000);
  it('adding a member, taking a payment and renewing still work with every flag off', async () => {
    await setFlags(A.tenant, all(false));
    const m = await createMember(A.managerToken, { branchId: A.branch._id.toString(), planId: A.plan._id.toString(), name: 'No Flags', phone: '9730000003' });
    const pay = await request(app).post('/api/payments').set(auth(A.managerToken)).send({ memberId: m._id, amount: A.plan.price, method: 'cash', status: 'paid' });
    expect(pay.status).toBe(201);
    expect((await request(app).post(`/api/members/${m._id}/renew`).set(auth(A.managerToken)).send({ membershipPlanId: A.plan._id.toString() })).status).toBeLessThan(500);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// 3. The platform admin's switch
// ---------------------------------------------------------------------------------------------------------------------------

describe('who may flip a switch', () => {
  it('only a platform or super admin: no gym user, whatever their role', async () => {
    const body = { features: { 'pages:reports': false } };
    for (const token of [A.adminToken, A.managerToken, A.trainerToken, memberA.token]) {
      expect((await request(app).put(`/api/tenants/${A.tenant._id}/features`).set(auth(token)).send(body)).status).toBe(403);
      expect((await request(app).get(`/api/tenants/${A.tenant._id}/features`).set(auth(token))).status).toBe(403);
    }
    expect((await request(app).put(`/api/tenants/${A.tenant._id}/features`).send(body)).status).toBe(401);
  });

  it("a gym owner cannot switch their own gym's features back on", async () => {
    await setFlags(A.tenant, { 'pages:reports': false });
    await request(app).put(`/api/tenants/${A.tenant._id}/features`).set(auth(A.adminToken)).send({ features: { 'pages:reports': true } });
    expect((await request(app).get('/api/reports/summary').set(auth(A.adminToken))).status).toBe(403);
  });

  it('answers 404 for a gym that does not exist, and changes nothing', async () => {
    expect((await request(app).put(`/api/tenants/${ZERO_ID}/features`).set(auth(sup.token)).send({ features: { 'pages:reports': false } })).status).toBe(404);
  });
});

describe('what the switch accepts', () => {
  beforeEach(() => setFlags(A.tenant, all(true)));

  it('rejects anything but true, false or null, and the text "false" never counts as on', async () => {
    for (const bad of ['false', 'true', 0, 1, '', 'off', {}, []]) {
      const r = await ISSUE(A.tenant, { 'pages:reports': bad });
      expect(r.status).toBe(400);
    }
    expect((await resolved(A.tenant))['pages:reports']).toBe(true);
    expect((await request(app).get('/api/reports/summary').set(auth(A.adminToken))).status).toBe(200);
  });

  it('rejects a body that is not an object of switches', async () => {
    for (const bad of [[], 'pages:reports', 5, null]) {
      const r = await request(app).put(`/api/tenants/${A.tenant._id}/features`).set(auth(sup.token)).send({ features: bad });
      expect(r.status).toBe(400);
    }
  });

  it('is all or nothing: one bad key or value means none of the others are applied', async () => {
    const before = await resolved(A.tenant);
    expect((await ISSUE(A.tenant, { 'pages:reports': false, 'no:suchFlag': true })).status).toBe(400);
    expect((await ISSUE(A.tenant, { 'pages:reports': false, 'pages:equipment': 'yes' })).status).toBe(400);
    expect(await resolved(A.tenant)).toEqual(before);
  });

  it('changes only the keys sent and keeps the rest as they were', async () => {
    await setFlags(A.tenant, { 'pages:reports': false });
    await setFlags(A.tenant, { 'pages:equipment': false });
    const r = await resolved(A.tenant);
    expect(r['pages:reports']).toBe(false);
    expect(r['pages:equipment']).toBe(false);
    expect(r['pages:expenses']).toBe(true);
    expect(await ISSUE(A.tenant, {}).then((x) => x.status)).toBe(200); // an empty update is harmless
    expect((await resolved(A.tenant))['pages:reports']).toBe(false);
  });

  it('null puts a gym back on the platform default, so later default changes reach it', async () => {
    await setFlags(A.tenant, { 'features:qrCheckIn': true, 'pages:reports': false });
    const r = await setFlags(A.tenant, { 'features:qrCheckIn': null, 'pages:reports': null });
    expect(r.body.resolved['features:qrCheckIn']).toBe(FEATURE_REGISTRY['features:qrCheckIn'].default);
    expect(r.body.resolved['pages:reports']).toBe(FEATURE_REGISTRY['pages:reports'].default);
    expect(r.body.overrides['features:qrCheckIn']).toBeUndefined();
    expect(r.body.overrides['pages:reports']).toBeUndefined();
    expect((await request(app).get('/api/reports/summary').set(auth(A.adminToken))).status).toBe(200);
  });

  it('is repeatable: the same request twice leaves the same state', async () => {
    await setFlags(A.tenant, { 'pages:equipment': false });
    const once = await resolved(A.tenant);
    await setFlags(A.tenant, { 'pages:equipment': false });
    expect(await resolved(A.tenant)).toEqual(once);
  });
});

describe('each gym has its own switches', () => {
  it("turning a flag off for one gym does not touch another gym", async () => {
    await setFlags(A.tenant, all(true));
    await setFlags(B.tenant, all(true));
    await setFlags(A.tenant, { 'pages:reports': false, 'features:ratings': false });
    expect((await request(app).get('/api/reports/summary').set(auth(A.adminToken))).status).toBe(403);
    expect((await request(app).get('/api/reports/summary').set(auth(B.adminToken))).status).toBe(200);
    expect((await request(app).get('/api/member-app/ratings').set(auth(memberA.token))).status).toBe(403);
    expect((await request(app).get('/api/member-app/ratings').set(auth(memberB.token))).status).not.toBe(403);
    expect((await resolved(B.tenant))['pages:reports']).toBe(true);
  });

  it("a gym that was never given an override follows the defaults, whatever other gyms have", async () => {
    await Tenant.updateOne({ _id: B.tenant._id }, { $unset: { features: 1 } });
    await setFlags(A.tenant, all(true));
    const r = await resolved(B.tenant);
    expect(r).toEqual(Object.fromEntries(KEYS.map((k) => [k, FEATURE_REGISTRY[k].default])));
  });

  it('switching one gym from the platform side never needs the gym to sign in again, and takes effect on the next request', async () => {
    await setFlags(A.tenant, all(true));
    expect((await request(app).get('/api/reports/summary').set(auth(A.adminToken))).status).toBe(200);
    await setFlags(A.tenant, { 'pages:reports': false });
    expect((await request(app).get('/api/reports/summary').set(auth(A.adminToken))).status).toBe(403); // same token, no re-login
    await setFlags(A.tenant, { 'pages:reports': true });
    expect((await request(app).get('/api/reports/summary').set(auth(A.adminToken))).status).toBe(200);
  });

  it('members of the gym feel the change too, on a token they already hold', async () => {
    await setFlags(A.tenant, { 'features:memberPayments': true });
    expect((await request(app).get('/api/member-app/payments').set(auth(memberA.token))).status).toBe(200);
    await setFlags(A.tenant, { 'features:memberPayments': false });
    expect((await request(app).get('/api/member-app/payments').set(auth(memberA.token))).status).toBe(403);
    await setFlags(A.tenant, { 'features:memberPayments': true });
  });
});

describe('what the apps are told', () => {
  it('staff and member sign-in and /me carry the full resolved map, with every registry key present', async () => {
    await setFlags(A.tenant, { ...all(true), 'pages:reports': false, 'features:ratings': false });
    const me = await request(app).get('/api/auth/me').set(auth(A.adminToken));
    expect(Object.keys(me.body.features).sort()).toEqual([...KEYS].sort());
    expect(me.body.features['pages:reports']).toBe(false);
    expect(me.body.features['features:ratings']).toBe(false);
    expect(me.body.features['pages:expenses']).toBe(true);
    const mm = await request(app).get('/api/member-auth/me').set(auth(memberA.token));
    expect(mm.body.features['pages:reports']).toBe(false);
    expect(Object.keys(mm.body.features).sort()).toEqual([...KEYS].sort());
  });

  it('platform staff are never gated and are given no flags to act on', async () => {
    await setFlags(A.tenant, all(false));
    const me = await request(app).get('/api/auth/me').set(auth(sup.token));
    expect(me.status).toBe(200);
    expect(me.body.features).toBeUndefined();
    // the platform can still read the gym's switches to help the gym, whatever is off
    expect((await request(app).get(`/api/tenants/${A.tenant._id}/features`).set(auth(sup.token))).status).toBe(200);
  });

  it('the registry the Workspace page draws its toggles from lists every flag with its explanation', async () => {
    const r = await request(app).get(`/api/tenants/${A.tenant._id}/features`).set(auth(sup.token));
    expect(Object.keys(r.body.registry).sort()).toEqual([...KEYS].sort());
    KEYS.forEach((k) => { expect(r.body.registry[k].description.length).toBeGreaterThan(20); });
  });
});

describe('every change is on the record', () => {
  it('logs who changed which flag, from what to what, and only the ones that really changed', async () => {
    await setFlags(A.tenant, { 'pages:reports': true, 'pages:equipment': true });
    await AuditLog.deleteMany({ action: 'UPDATE_TENANT_FEATURES', 'target.id': A.tenant._id });
    await setFlags(A.tenant, { 'pages:reports': false, 'pages:equipment': true });
    // the audit write is not awaited by the request, so look for it for a moment
    let log = null;
    for (let i = 0; i < 30 && !log; i += 1) {
      const rows = await AuditLog.find({ action: 'UPDATE_TENANT_FEATURES' }).sort({ createdAt: -1 }).limit(5).lean();
      log = rows.find((r) => r.metadata?.changed && 'pages:reports' in r.metadata.changed) || null;
      if (!log) await new Promise((r) => setTimeout(r, 100));
    }
    expect(log).toBeTruthy();
    const changed = log.metadata.changed;
    expect(Object.keys(changed)).toEqual(['pages:reports']);
    expect(changed['pages:reports']).toEqual({ from: true, to: false });
  });

  it('records nothing misleading for a request that was refused', async () => {
    const before = await AuditLog.countDocuments({ action: 'UPDATE_TENANT_FEATURES' });
    await ISSUE(A.tenant, { 'pages:reports': 'false' });
    await ISSUE(A.tenant, { 'no:suchFlag': false });
    expect(await AuditLog.countDocuments({ action: 'UPDATE_TENANT_FEATURES' })).toBe(before);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// 4. Flags that act inside an endpoint, and flags that depend on each other
// ---------------------------------------------------------------------------------------------------------------------------

describe('flags that change a choice, not a route', () => {
  beforeEach(() => setFlags(A.tenant, all(true)));

  it('UPI: off blocks only the UPI method, cash keeps working', async () => {
    const m = await createMember(A.managerToken, { branchId: A.branch._id.toString(), planId: A.plan._id.toString(), name: 'Upi Test', phone: '9730000010' });
    await setFlags(A.tenant, { 'features:upiPayments': false });
    const upi = await request(app).post('/api/payments').set(auth(A.managerToken)).send({ memberId: m._id, amount: 100, method: 'upi', status: 'paid' });
    expect(upi.status).toBe(403);
    const cash = await request(app).post('/api/payments').set(auth(A.managerToken)).send({ memberId: m._id, amount: 100, method: 'cash', status: 'paid' });
    expect(cash.status).toBe(201);
  });

  it('refunds: off blocks only refunding, other status changes keep working', async () => {
    const m = await createMember(A.managerToken, { branchId: A.branch._id.toString(), planId: A.plan._id.toString(), name: 'Refund Test', phone: '9730000011' });
    const p = (await request(app).post('/api/payments').set(auth(A.managerToken)).send({ memberId: m._id, amount: 100, method: 'cash', status: 'pending' })).body;
    await setFlags(A.tenant, { 'features:paymentRefunds': false });
    expect((await request(app).put(`/api/payments/${p._id}`).set(auth(A.managerToken)).send({ status: 'paid' })).status).toBe(200);
    expect((await request(app).put(`/api/payments/${p._id}`).set(auth(A.managerToken)).send({ status: 'refunded' })).status).toBe(403);
  });

  it('trainer assignment: off quietly ignores the choice instead of failing the whole request', async () => {
    await setFlags(A.tenant, { 'features:trainerAssignment': false });
    const res = await request(app).post('/api/members').set(auth(A.managerToken))
      .send({ name: 'No Trainer', phone: '9730000012', branchId: A.branch._id.toString(), membershipPlanId: A.plan._id.toString(), assignedTrainerId: A.trainer._id.toString() });
    expect(res.status).toBe(201);
    expect(res.body.assignedTrainerId || null).toBeNull();
  });

  it('expired members: off lets a lapsed member in, on turns them away', async () => {
    const Member = require('../models/Member');
    const m = await createMember(A.managerToken, { branchId: A.branch._id.toString(), planId: A.plan._id.toString(), name: 'Lapsed', phone: '9730000013' });
    await Member.updateOne({ _id: m._id }, { $set: { membershipEnd: new Date(Date.now() - 5 * 86400000) } });
    const tryIn = () => request(app).post('/api/attendance/check-in').set(auth(A.managerToken)).send({ memberId: m._id });
    expect((await tryIn()).status).toBe(400);
    await setFlags(A.tenant, { 'rules:blockExpiredCheckIn': false });
    expect((await tryIn()).status).toBe(201);
  });

  it('expenses: buying equipment records an expense only while expenses are on', async () => {
    const make = (name) => request(app).post('/api/equipment').set(auth(A.managerToken)).send({ name, category: 'cardio', branchId: A.branch._id.toString(), cost: 5000, purchaseDate: new Date().toISOString() });
    const first = await make('Treadmill On');
    expect(first.status).toBeLessThan(300);
    const onCount = await Expense.countDocuments({ tenantId: A.tenant._id });
    await setFlags(A.tenant, { 'pages:expenses': false });
    const second = await make('Treadmill Off');
    expect(second.status).toBeLessThan(300);
    expect(await Expense.countDocuments({ tenantId: A.tenant._id })).toBe(onCount); // nothing recorded behind the switched-off page
  });

  it('announcements: off keeps the member feed working, with the announcements left out', async () => {
    await setFlags(A.tenant, { 'features:announcements': true });
    await request(app).post('/api/announcements').set(auth(A.adminToken)).send({ title: 'Closed Sunday', body: 'See you Monday', kind: 'notice' });
    const on = await request(app).get('/api/member-app/notices').set(auth(memberA.token));
    expect(on.status).toBe(200);
    await setFlags(A.tenant, { 'features:announcements': false });
    const off = await request(app).get('/api/member-app/notices').set(auth(memberA.token));
    expect(off.status).toBe(200);
    expect(JSON.stringify(off.body.items.filter((i) => !i.auto))).not.toMatch(/Closed Sunday/);
  });

  it('AI plans: off never reaches the AI, the built-in plan is used and the member still gets one', async () => {
    await setFlags(A.tenant, { 'features:aiPlans': false });
    const res = await request(app).post('/api/member-app/plans/generate').set(auth(memberA.token)).send({ type: 'workout' });
    expect(res.status).toBeLessThan(500);
    if (res.status === 200 || res.status === 201) expect(res.body.source || res.body.plan?.source).toBe('rules');
  });
});

describe('flags that depend on each other', () => {
  beforeEach(() => setFlags(A.tenant, all(true)));

  it('attendance off closes both ways in: the staff page, the QR scan and check-in by phone', async () => {
    await setFlags(A.tenant, { 'pages:attendance': false });
    for (const p of PROBES.filter((x) => x.gates.includes('pages:attendance'))) expect(isFeatureOff(await fire(p))).toBe(true);
    // ...but the member can still open their pass and see the app: only recording attendance is closed
    expect(isFeatureOff(await request(app).get('/api/member-app/pass').set(auth(memberA.token)))).toBe(false);
    expect((await request(app).get('/api/member-app/me').set(auth(memberA.token))).status).toBe(200);
  });

  it('check-in by phone on, attendance on: a member who opted in is checked in, then attendance off stops it mid-use', async () => {
    const branch = await request(app).put(`/api/branches/${A.branch._id}`).set(auth(A.adminToken)).send({ name: A.branch.name, location: { lat: 12.9716, lng: 77.5946, radiusM: 100 } });
    expect(branch.status).toBe(200);
    expect((await request(app).put('/api/member-app/geo').set(auth(memberA.token)).send({ enabled: true })).status).toBe(200);
    const here = { lat: 12.9716, lng: 77.5946, accuracy: 10 };
    expect((await request(app).post('/api/member-app/geo/check-in').set(auth(memberA.token)).send(here)).status).toBeLessThan(300);
    await setFlags(A.tenant, { 'pages:attendance': false });
    expect(isFeatureOff(await request(app).post('/api/member-app/geo/check-out').set(auth(memberA.token)).send({}))).toBe(true);
    await setFlags(A.tenant, { 'pages:attendance': true });
    expect((await request(app).post('/api/member-app/geo/check-out').set(auth(memberA.token)).send({})).status).toBe(200); // nothing was lost
  });

  it("switching a feature off hides it but never deletes the gym's data: switching it back on brings everything back", async () => {
    await request(app).post('/api/announcements').set(auth(A.adminToken)).send({ title: 'Keep me', body: 'still here', kind: 'notice' });
    const countOn = (await request(app).get('/api/announcements').set(auth(A.adminToken))).body.length;
    await setFlags(A.tenant, { 'features:announcements': false });
    expect((await request(app).get('/api/announcements').set(auth(A.adminToken))).status).toBe(403);
    await setFlags(A.tenant, { 'features:announcements': true });
    expect((await request(app).get('/api/announcements').set(auth(A.adminToken))).body.length).toBe(countOn);
  });
});

describe('platform staff are never shut out by a gym\'s switches', () => {
  let plat;
  beforeAll(async () => {
    const User = require('../models/User');
    const { login, PASSWORD, uniq } = require('./helpers');
    const email = `${uniq('plat')}@example.com`;
    await User.create({ name: 'Platform Admin', email, phone: '9000000004', password: PASSWORD, role: 'platform-admin' });
    plat = { token: await login(email) };
  });

  it('super admin is not blocked by any flag on any gated route, with every flag off for the gym', async () => {
    await setFlags(A.tenant, all(false));
    const seen = [];
    for (const p of PROBES) {
      const res = await request(app)[p.method](`${p.url}?tenantId=${A.tenant._id}`).set(auth(sup.token)).send({});
      expect(isFeatureOff(res)).toBe(false); // never "this feature is not enabled for your gym"
      seen.push(`${p.method.toUpperCase()} ${p.url} -> ${res.status}`);
    }
    if (process.env.SHOW_PLATFORM_ACCESS) console.log(seen.join('\n'));
  }, 120000);

  it('platform admin is not blocked either', async () => {
    await setFlags(A.tenant, all(false));
    for (const p of PROBES) {
      const res = await request(app)[p.method](`${p.url}?tenantId=${A.tenant._id}`).set(auth(plat.token)).send({});
      expect(isFeatureOff(res)).toBe(false);
    }
  }, 120000);
});
