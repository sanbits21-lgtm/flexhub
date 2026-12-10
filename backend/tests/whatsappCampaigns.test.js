// These tests post callbacks without Meta's signature; the refusal of unsigned callbacks has its own test in whatsappBulk.test.js.
process.env.WHATSAPP_ALLOW_UNSIGNED = 'on';
const {
  app, request, connect, disconnect, seedTenant, createMember, auth,
} = require('./helpers');
const mongoose = require('mongoose');
const Tenant = require('../models/Tenant');
const Member = require('../models/Member');
const Branch = require('../models/Branch');
const Attendance = require('../models/Attendance');
const MemberPayment = require('../models/MemberPayment');
const WhatsAppConfig = require('../models/WhatsAppConfig');
const WhatsAppMessage = require('../models/WhatsAppMessage');
const WhatsAppCampaign = require('../models/WhatsAppCampaign');
const { runDue } = require('../utils/whatsappAuto');

// A gym's own WhatsApp campaigns, the optional daily send, members' agreement to promotional messages, and the gym's own daily limit.
// Meta is never called: fetch is replaced by a stand-in that answers like the Graph API and remembers every call.

const DAY = 86400000;
let C; let D; let calls; let behave;

const TEMPLATES = [
  { name: 'renewal_soon', language: 'en', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hi {{1}}, {{2}}: ends {{3}} ({{4}}).' }] },
  { name: 'birthday_wish', language: 'en', category: 'MARKETING', components: [{ type: 'BODY', text: 'Happy birthday {{1}}! From {{2}}.' }] },
  { name: 'welcome_note', language: 'en', category: 'UTILITY', components: [{ type: 'BODY', text: 'Welcome {{1}} to {{2}}. Your code is {{3}}.' }] },
  { name: 'payment_due', language: 'en', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hi {{1}}, {{2}} is due at {{3}}.' }] },
  { name: 'win_back', language: 'en', category: 'MARKETING', components: [{ type: 'BODY', text: 'We miss you {{1}}!' }] },
  { name: 'plain_hello', language: 'en', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hello' }] },
];

const fakeGraph = () => jest.fn(async (url, opts = {}) => {
  const u = String(url);
  const body = opts.body ? JSON.parse(opts.body) : null;
  calls.push({ url: u, method: opts.method || 'GET', body });
  const reply = behave ? await behave(u, body) : null;
  if (reply) return { ok: reply.ok !== false, status: reply.status || (reply.ok === false ? 400 : 200), json: async () => reply.json };
  if (/\/message_templates/.test(u)) return { ok: true, status: 200, json: async () => ({ data: TEMPLATES }) };
  if (/\/messages$/.test(u)) return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${calls.length}` }] }) };
  return { ok: true, status: 200, json: async () => ({ display_phone_number: '+91 98765 43210', verified_name: 'Iron Gym', quality_rating: 'GREEN' }) };
});
const sends = () => calls.filter((c) => /\/messages$/.test(c.url));
const paramsOf = (c) => c.body.template.components[0].parameters.map((p) => p.text);

let seq = 0;
const phone = () => `98760${String(10000 + (seq += 1)).padStart(5, '0')}`;
const flag = (t, on) => Tenant.updateOne({ _id: t.tenant._id }, { $set: { 'features.features:whatsappBulk': on } });
const person = async (t, over = {}) => {
  const m = await createMember(t.managerToken, { branchId: (over.branch || t.branch)._id.toString(), planId: t.plan._id.toString(), name: over.name || 'Some Person', phone: over.phone || phone() });
  if (over.branch) await Member.updateOne({ _id: m._id }, { $set: { branchId: over.branch._id } });
  if (over.set) await Member.updateOne({ _id: m._id }, { $set: over.set });
  return m;
};
const wipe = async (t) => { await Member.deleteMany({ tenantId: t.tenant._id }); await WhatsAppMessage.deleteMany({ tenantId: t.tenant._id }); await MemberPayment.deleteMany({ tenantId: t.tenant._id }); await Attendance.deleteMany({ tenantId: t.tenant._id }); };

const connectAndReady = async (t) => {
  const r = await request(app).put('/api/whatsapp/config').set(auth(t.adminToken))
    .send({ phoneNumberId: '109876543210', wabaId: '209876543210', accessToken: 'EAAG-token', templates: { expiring: { name: 'renewal_soon', lang: 'en', paramCount: 4 }, expired: { name: 'renewal_soon', lang: 'en', paramCount: 4 } }, consentConfirmed: true });
  if (r.status !== 200) throw new Error(`connect failed ${r.status} ${JSON.stringify(r.body)}`);
};
const make = (t, body, token = t.adminToken) => request(app).post('/api/whatsapp/campaigns').set(auth(token)).send(body);
const campaign = async (t, over = {}) => {
  const r = await make(t, { name: 'Birthday', audience: { kind: 'birthday' }, template: { name: 'birthday_wish', lang: 'en' }, params: [{ source: 'firstName' }, { source: 'gym' }], ...over });
  if (r.status !== 201) throw new Error(`campaign failed ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const preview = (t, id, body = {}, token = t.adminToken) => request(app).post(`/api/whatsapp/campaigns/${id}/preview`).set(auth(token)).send(body);
const send = (t, id, body = {}, token = t.adminToken) => request(app).post(`/api/whatsapp/campaigns/${id}/send`).set(auth(token)).send(body);

// A date of birth that falls today on an Indian clock, and one that does not.
const dobToday = () => { const d = new Date(Date.now() + 5.5 * 3600e3); return new Date(Date.UTC(1995, d.getUTCMonth(), d.getUTCDate())); };
const dobOther = () => { const d = new Date(Date.now() + 5.5 * 3600e3 + 3 * DAY); return new Date(Date.UTC(1995, d.getUTCMonth(), d.getUTCDate())); };
const oid = (id) => new mongoose.Types.ObjectId(String(id));
const backdate = (m, days) => Member.collection.updateOne({ _id: oid(m._id) }, { $set: { createdAt: new Date(Date.now() - days * DAY) } });
const optIn = (m) => Member.updateOne({ _id: m._id }, { $set: { whatsappMarketingOptIn: true, whatsappMarketingOptInAt: new Date() } });

beforeAll(async () => {
  await connect();
  C = await seedTenant('camp-c');
  D = await seedTenant('camp-d');
  await flag(C, true); await flag(D, true);
  calls = []; global.fetch = fakeGraph();
  await connectAndReady(C); await connectAndReady(D);
}, 120000);
afterAll(async () => { delete global.fetch; await disconnect(); });
beforeEach(() => { calls = []; behave = null; global.fetch = fakeGraph(); });

describe('setting up a campaign', () => {
  afterEach(async () => { await WhatsAppCampaign.deleteMany({ tenantId: C.tenant._id }); });

  it('the owner builds one from an approved template and says what goes in each placeholder', async () => {
    const r = await make(C, { name: 'Welcome', audience: { kind: 'new_member', days: 2 }, template: { name: 'welcome_note', lang: 'en' }, params: [{ source: 'firstName' }, { source: 'gym' }, { source: 'memberCode' }] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ name: 'Welcome', type: 'utility', audience: { kind: 'new_member', days: 2 }, template: { name: 'welcome_note', paramCount: 3, category: 'UTILITY' }, resendAfterDays: 365 });
    expect(calls.some((c) => /message_templates/.test(c.url))).toBe(true); // checked with WhatsApp, not taken on trust
  });

  it('a template WhatsApp calls MARKETING is always treated as promotional, whatever the gym says', async () => {
    const r = await make(C, { name: 'Wish', type: 'utility', audience: { kind: 'birthday' }, template: { name: 'birthday_wish' }, params: [{ source: 'firstName' }, { source: 'gym' }] });
    expect(r.body.type).toBe('marketing');
    expect(r.body.template.category).toBe('MARKETING');
  });

  it('refuses a template that is not approved, wrong placeholders, bad sources and bad numbers', async () => {
    const base = { name: 'X', audience: { kind: 'all' }, template: { name: 'win_back' }, params: [{ source: 'firstName' }] };
    expect((await make(C, { ...base, template: { name: 'not_a_template' } })).status).toBe(400);
    expect((await make(C, { ...base, params: [] })).body.message).toMatch(/1 value/);
    expect((await make(C, { ...base, params: [{ source: 'passwordHash' }] })).status).toBe(400);
    expect((await make(C, { ...base, params: [{ source: 'text', text: '' }] })).status).toBe(400);
    expect((await make(C, { ...base, name: '' })).status).toBe(400);
    expect((await make(C, { ...base, audience: { kind: 'everyone-in-india' } })).status).toBe(400);
    expect((await make(C, { ...base, resendAfterDays: 0 })).status).toBe(400);
    expect((await make(C, { ...base, resendAfterDays: 'soon' })).status).toBe(400);
    expect((await make(C, { ...base, auto: { enabled: true, hour: 30 } })).status).toBe(400);
    expect((await make(C, { ...base, audience: { kind: 'all', branchId: '000000000000000000000000' } })).status).toBe(400);
    expect(await WhatsAppCampaign.countDocuments({ tenantId: C.tenant._id })).toBe(0);
  });

  it("a branch from another gym cannot be chosen", async () => {
    const r = await make(C, { name: 'X', audience: { kind: 'all', branchId: String(D.branch._id) }, template: { name: 'win_back' }, params: [{ source: 'firstName' }] });
    expect(r.status).toBe(400);
  });

  it('says so plainly when WhatsApp cannot be asked', async () => {
    behave = (url) => (/message_templates/.test(url) ? { ok: false, status: 401, json: { error: { message: 'x', code: 190 } } } : null);
    const r = await make(C, { name: 'X', audience: { kind: 'all' }, template: { name: 'win_back' }, params: [{ source: 'firstName' }] });
    expect(r.status).toBe(502);
    expect(r.body.message).toMatch(/access token/i);
  });

  it('only the owner can create, change, test or delete; a branch manager can list; trainers and members cannot', async () => {
    const c = await campaign(C);
    expect((await make(C, { name: 'X' }, C.managerToken)).status).toBe(403);
    expect((await request(app).put(`/api/whatsapp/campaigns/${c.id}`).set(auth(C.managerToken)).send({ name: 'Y' })).status).toBe(403);
    expect((await request(app).delete(`/api/whatsapp/campaigns/${c.id}`).set(auth(C.managerToken))).status).toBe(403);
    expect((await request(app).post(`/api/whatsapp/campaigns/${c.id}/test`).set(auth(C.managerToken)).send({ to: '9876543210' })).status).toBe(403);
    expect((await request(app).get('/api/whatsapp/campaigns').set(auth(C.managerToken))).body.map((x) => x.name)).toEqual(['Birthday']);
    expect((await request(app).get('/api/whatsapp/campaigns').set(auth(C.trainerToken))).status).toBe(403);
    expect((await request(app).get('/api/whatsapp/campaigns')).status).toBe(401);
  });

  it('can be edited and switched off, and a switched-off campaign cannot be sent', async () => {
    const c = await campaign(C);
    const put = await request(app).put(`/api/whatsapp/campaigns/${c.id}`).set(auth(C.adminToken)).send({ name: 'Birthday wishes', isActive: false });
    expect(put.body).toMatchObject({ name: 'Birthday wishes', isActive: false });
    expect(put.body.template.name).toBe('birthday_wish'); // what was not sent is kept
    expect((await send(C, c.id)).status).toBe(409);
    expect((await request(app).delete(`/api/whatsapp/campaigns/${c.id}`).set(auth(C.adminToken))).status).toBe(200);
    expect((await request(app).get('/api/whatsapp/campaigns').set(auth(C.adminToken))).body).toEqual([]);
  });

  it('a gym can have at most 30', async () => {
    for (let i = 0; i < 30; i += 1) await WhatsAppCampaign.create({ tenantId: C.tenant._id, name: `c${i}`, audience: { kind: 'all' }, template: { name: 'plain_hello' }, params: [] });
    const r = await make(C, { name: 'one too many', audience: { kind: 'all' }, template: { name: 'plain_hello' }, params: [] });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/30/);
  });
});

describe('who each kind of campaign goes to', () => {
  beforeEach(async () => { await wipe(C); await WhatsAppCampaign.deleteMany({ tenantId: C.tenant._id }); });

  it('birthdays: members whose birthday is today (India time), and only promotional consent counts', async () => {
    const yes = await person(C, { name: 'Born Today', set: { dob: dobToday() } });
    const noConsent = await person(C, { name: 'Born Today No Consent', set: { dob: dobToday() } });
    await person(C, { name: 'Born Later', set: { dob: dobOther() } });
    await person(C, { name: 'No Birthday Saved' });
    await optIn(yes);
    const c = await campaign(C);
    const p = await preview(C, c.id);
    expect(p.body.people.map((x) => x.name)).toEqual(['Born Today']);
    expect(p.body.skipped.noMarketingOptIn).toBe(1);
    expect(p.body.needsOptIn).toBe(true);
    const r = await send(C, c.id);
    expect(r.body.sent).toBe(1);
    expect(paramsOf(sends()[0])).toEqual(['Born', 'camp-c Gym']);
    expect(noConsent).toBeTruthy();
  });

  it('a member who asked to stop is never sent anything, even with promotional consent', async () => {
    const m = await person(C, { name: 'Stopped', set: { dob: dobToday(), whatsappOptOut: true } });
    await optIn(m);
    const c = await campaign(C);
    expect((await preview(C, c.id)).body.skipped.optedOut).toBe(1);
    expect((await send(C, c.id)).body.sent).toBe(0);
  });

  it('a birthday wish is sent once a year, not every day of the birthday', async () => {
    const m = await person(C, { name: 'Once A Year', set: { dob: dobToday() } });
    await optIn(m);
    const c = await campaign(C);
    expect((await send(C, c.id)).body.sent).toBe(1);
    const again = await send(C, c.id);
    expect(again.body.sent).toBe(0);
    expect(again.body.skipped.recentlySent).toBe(1);
  });

  it('new members: joined within the window, welcomed once', async () => {
    await person(C, { name: 'Brand New' });
    const old = await person(C, { name: 'Joined Long Ago' });
    await backdate(old, 40);
    const c = await campaign(C, { name: 'Welcome', audience: { kind: 'new_member', days: 3 }, template: { name: 'welcome_note' }, params: [{ source: 'firstName' }, { source: 'gym' }, { source: 'memberCode' }] });
    const r = await send(C, c.id);
    expect(r.body.sent).toBe(1);
    expect(paramsOf(sends()[0])[0]).toBe('Brand');
    expect(paramsOf(sends()[0])[2]).toMatch(/^[A-Z0-9-]+$/); // the member code fills the third value
    expect((await send(C, c.id)).body.sent).toBe(0); // never welcomed twice
  });

  it('payment due: members with a pending payment, with the total owed', async () => {
    const owes = await person(C, { name: 'Owes Money' });
    const paid = await person(C, { name: 'Paid Up' });
    const mkPay = (m, amount, status, n) => MemberPayment.create({ tenantId: C.tenant._id, branchId: C.branch._id, memberId: m._id, amount, status, method: 'cash', invoiceNumber: `INV-CAMP-${Date.now()}-${n}` });
    await mkPay(owes, 1000, 'pending', 1); await mkPay(owes, 500, 'pending', 2); await mkPay(paid, 700, 'paid', 3);
    const c = await campaign(C, { name: 'Due', audience: { kind: 'pending_payment' }, template: { name: 'payment_due' }, params: [{ source: 'firstName' }, { source: 'amountDue' }, { source: 'gym' }] });
    const r = await send(C, c.id);
    expect(r.body.sent).toBe(1);
    expect(paramsOf(sends()[0])).toEqual(['Owes', 'Rs 1,500', 'camp-c Gym']);
  });

  it('members who have not visited: in good standing, not seen for the window, attendance counted', async () => {
    const quiet = await person(C, { name: 'Gone Quiet' });
    const regular = await person(C, { name: 'Regular' });
    const fresh = await person(C, { name: 'Just Joined' });
    for (const m of [quiet, regular]) await backdate(m, 90);
    await Attendance.create({ tenantId: C.tenant._id, branchId: C.branch._id, memberId: regular._id, checkInAt: new Date(Date.now() - 2 * DAY), method: 'manual' });
    await Attendance.create({ tenantId: C.tenant._id, branchId: C.branch._id, memberId: quiet._id, checkInAt: new Date(Date.now() - 60 * DAY), method: 'manual' });
    await optIn(quiet); await optIn(regular); await optIn(fresh);
    const c = await campaign(C, { name: 'Win back', audience: { kind: 'inactive', days: 30 }, template: { name: 'win_back' }, params: [{ source: 'firstName' }] });
    const p = await preview(C, c.id);
    expect(p.body.people.map((x) => x.name)).toEqual(['Gone Quiet']);
  });

  it('everyone: only members in good standing (not expired, frozen or deactivated)', async () => {
    await person(C, { name: 'Active' });
    await person(C, { name: 'Expired', set: { membershipEnd: new Date(Date.now() - 5 * DAY) } });
    await person(C, { name: 'Frozen', set: { membershipStatus: 'frozen' } });
    await person(C, { name: 'Left', set: { isActive: false } });
    const c = await campaign(C, { name: 'Notice', type: 'utility', audience: { kind: 'all' }, template: { name: 'plain_hello' }, params: [] });
    expect((await preview(C, c.id)).body.people.map((x) => x.name)).toEqual(['Active']);
  });

  it('a campaign for one branch goes to that branch only, and a branch manager only ever reaches their own', async () => {
    const other = await Branch.create({ tenantId: C.tenant._id, name: 'Other' });
    await person(C, { name: 'Main Person' });
    await person(C, { name: 'Other Person', branch: other });
    const all = await campaign(C, { name: 'All', audience: { kind: 'all' }, template: { name: 'plain_hello' }, params: [] });
    expect((await preview(C, all.id)).body.people.map((x) => x.name).sort()).toEqual(['Main Person', 'Other Person']);
    expect((await preview(C, all.id, {}, C.managerToken)).body.people.map((x) => x.name)).toEqual(['Main Person']);
    const onlyOther = await campaign(C, { name: 'Other only', audience: { kind: 'all', branchId: String(other._id) }, template: { name: 'plain_hello' }, params: [] });
    expect((await preview(C, onlyOther.id)).body.people.map((x) => x.name)).toEqual(['Other Person']);
    expect((await preview(C, onlyOther.id, {}, C.managerToken)).body.people).toEqual([]); // the manager's own branch is not this one
  });
});

describe('what fills each placeholder', () => {
  beforeEach(async () => { await wipe(C); await WhatsAppCampaign.deleteMany({ tenantId: C.tenant._id }); });
  it('each source, in the order the gym chose', async () => {
    await person(C, { name: 'Asha Kumari', set: { dob: dobToday() } });
    const m = await Member.findOne({ tenantId: C.tenant._id });
    await optIn(m);
    await WhatsAppConfig.updateOne({ tenantId: C.tenant._id }, {});
    // a 6-value template made of every kind of value
    TEMPLATES.push({ name: 'everything', language: 'en', category: 'UTILITY', components: [{ type: 'BODY', text: '{{1}} {{2}} {{3}} {{4}} {{5}} {{6}} {{7}} {{8}}' }] });
    const c = await campaign(C, { name: 'Everything', type: 'utility', audience: { kind: 'birthday' }, template: { name: 'everything' }, params: [
      { source: 'fullName' }, { source: 'firstName' }, { source: 'gym' }, { source: 'branch' }, { source: 'plan' }, { source: 'endDate' }, { source: 'daysLeft' }, { source: 'text', text: 'Free smoothie\n\n  today' },
    ] });
    await send(C, c.id);
    const p = paramsOf(sends()[0]);
    expect(p[0]).toBe('Asha Kumari');
    expect(p[1]).toBe('Asha');
    expect(p[2]).toBe('camp-c Gym');
    expect(p[3]).toBe('camp-c Main');
    expect(p[4]).toBe('Monthly');
    expect(p[5]).toMatch(/\d{4}$/);
    expect(p[6]).toMatch(/days? left$/);
    expect(p[7]).toBe('Free smoothie today');
    TEMPLATES.pop();
  });
});

describe('consent', () => {
  beforeEach(async () => { await wipe(C); await WhatsAppCampaign.deleteMany({ tenantId: C.tenant._id }); });

  it('nothing is sent until the gym has confirmed its members agreed', async () => {
    const m = await person(C, { name: 'Needs Gym Consent', set: { dob: dobToday() } });
    await optIn(m);
    const c = await campaign(C);
    await request(app).put('/api/whatsapp/config').set(auth(C.adminToken)).send({ consentConfirmed: false });
    const r = await send(C, c.id);
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/agreed/);
    await request(app).put('/api/whatsapp/config').set(auth(C.adminToken)).send({ consentConfirmed: true });
    expect((await send(C, c.id)).body.sent).toBe(1);
  });

  it('a utility-type campaign built on a MARKETING template still needs each member\'s own agreement', async () => {
    const c = await campaign(C, { type: 'utility' }); // birthday_wish is MARKETING
    expect(c.type).toBe('marketing');
    // even if the stored type is forced back (an old record), the template category still decides
    await WhatsAppCampaign.updateOne({ _id: c.id }, { $set: { type: 'utility' } });
    await person(C, { name: 'No Promo Consent', set: { dob: dobToday() } });
    expect((await send(C, c.id)).body.sent).toBe(0);
  });

  it('a member agrees in the app, and can take it back', async () => {
    const m = await person(C, { name: 'App Member' });
    const a = await request(app).post(`/api/members/${m._id}/app-access`).set(auth(C.managerToken));
    const login = await request(app).post('/api/member-auth/login').send({ identifier: a.body.memberCode, password: a.body.password });
    const tok = login.body.token;
    const put = (v) => request(app).put('/api/member-app/me/whatsapp').set(auth(tok)).send({ marketing: v });
    expect((await put('yes')).status).toBe(400);
    expect((await put(true)).body).toMatchObject({ whatsappMarketingOptIn: true });
    const mine = await Member.findById(m._id);
    expect(mine.whatsappMarketingOptIn).toBe(true);
    expect(mine.whatsappMarketingOptInAt).toBeTruthy();
    expect((await request(app).get('/api/member-app/me').set(auth(tok))).body.whatsappMarketingOptIn).toBe(true);
    expect((await put(false)).body.whatsappMarketingOptIn).toBe(false);
    expect((await Member.findById(m._id)).whatsappMarketingOptInAt).toBeNull();
    await flag(C, false);
    expect((await put(true)).status).toBe(403); // only offered to members of a gym that uses WhatsApp
    await flag(C, true);
  });

  it('staff can record that a member agreed, or withdrew', async () => {
    const m = await person(C, { name: 'Staff Recorded' });
    const put = (v) => request(app).put(`/api/members/${m._id}`).set(auth(C.managerToken)).send({ whatsappMarketingOptIn: v });
    expect((await put(true)).status).toBe(200);
    expect((await Member.findById(m._id)).whatsappMarketingOptIn).toBe(true);
    expect((await put(false)).status).toBe(200);
    expect((await Member.findById(m._id)).whatsappMarketingOptIn).toBe(false);
    expect((await put('maybe')).status).toBe(400);
  });

  it('replying STOP withdraws promotional consent too', async () => {
    const m = await person(C, { name: 'Replies Stop', phone: '9876012345' });
    await optIn(m);
    const cfg = await WhatsAppConfig.findOne({ tenantId: C.tenant._id });
    await request(app).post(`/api/whatsapp/hook/${cfg.hookId}`).send({ entry: [{ changes: [{ value: { messages: [{ from: '919876012345', type: 'text', text: { body: 'STOP' } }] } }] }] });
    const after = await Member.findById(m._id);
    expect(after.whatsappOptOut).toBe(true);
    expect(after.whatsappMarketingOptIn).toBe(false);
  });
});

describe("the gym's own daily limit", () => {
  beforeEach(async () => { await wipe(C); await WhatsAppCampaign.deleteMany({ tenantId: C.tenant._id }); await WhatsAppConfig.updateOne({ tenantId: C.tenant._id }, { $set: { dailyLimit: null } }); });
  const setLimit = (v, token = C.adminToken) => request(app).put('/api/whatsapp/config').set(auth(token)).send({ dailyLimit: v });

  it('the owner sets it, within what the server allows, and can clear it', async () => {
    const ok = await setLimit(40);
    expect(ok.body).toMatchObject({ dailyLimit: 40, dailyLimitSetting: 40, maxDailyLimit: 1000 });
    for (const bad of [0, -5, 1.5, 'lots', 100000, [], {}]) expect((await setLimit(bad)).status).toBe(400);
    expect((await request(app).get('/api/whatsapp/config').set(auth(C.adminToken))).body.dailyLimit).toBe(40);
    expect((await setLimit(null)).body).toMatchObject({ dailyLimit: 1000, dailyLimitSetting: null });
    expect((await setLimit(10, C.managerToken)).status).toBe(403);
  });

  it('is enforced across reminders and campaigns together', async () => {
    await setLimit(3);
    for (let i = 0; i < 5; i += 1) await person(C, { name: `Lim ${i}` });
    const c = await campaign(C, { name: 'Everyone', type: 'utility', audience: { kind: 'all' }, template: { name: 'plain_hello' }, params: [] });
    const r = await send(C, c.id);
    expect(r.body.sent).toBe(3);
    expect(r.body.notSentBecauseOfLimit).toBe(2);
    const next = await send(C, c.id, { force: true });
    expect(next.status).toBe(429);
    expect(next.body.message).toMatch(/daily limit of 3/);
    const reminder = await request(app).post('/api/whatsapp/send').set(auth(C.adminToken)).send({ kind: 'expiring' });
    expect(reminder.status).toBe(429); // the one allowance covers both
  });

  it('is never above the server ceiling, even if a larger number was saved', async () => {
    process.env.WHATSAPP_DAILY_CAP = '2';
    try {
      await WhatsAppConfig.updateOne({ tenantId: C.tenant._id }, { $set: { dailyLimit: 500 } });
      for (let i = 0; i < 4; i += 1) await person(C, { name: `Cap ${i}` });
      const c = await campaign(C, { name: 'Everyone', type: 'utility', audience: { kind: 'all' }, template: { name: 'plain_hello' }, params: [] });
      expect((await send(C, c.id)).body.sent).toBe(2);
    } finally { delete process.env.WHATSAPP_DAILY_CAP; }
  });
});

describe('the daily automatic send', () => {
  // 09:30 India time on a given day
  const at = (iso = '2026-12-01') => new Date(`${iso}T04:00:00Z`);
  const reset = async () => {
    await wipe(C); await WhatsAppCampaign.deleteMany({ tenantId: C.tenant._id });
    await WhatsAppConfig.updateOne({ tenantId: C.tenant._id }, { $set: { dailyLimit: null, consentConfirmedAt: new Date(), sendingUntil: null, 'auto.expiring': { enabled: false, hour: 9, days: 7 }, 'auto.expired': { enabled: false, hour: 9, days: 30 } } });
  };
  const autoPut = (a) => request(app).put('/api/whatsapp/config').set(auth(C.adminToken)).send({ auto: a });
  const ending = (name, days) => person(C, { name, set: { membershipEnd: new Date(Date.now() + days * DAY) } });
  beforeEach(reset);

  it('reminders can be switched to daily, with an hour and a window, and are validated', async () => {
    const ok = await autoPut({ expiring: { enabled: true, hour: 8, days: 3 } });
    expect(ok.body.auto.expiring).toMatchObject({ enabled: true, hour: 8, days: 3 });
    for (const bad of [{ hour: 24 }, { hour: -1 }, { hour: 1.5 }, { days: 0 }, { days: 99 }, { enabled: 'yes' }]) expect((await autoPut({ expiring: bad })).status).toBe(400);
    expect((await autoPut({ expiring: { enabled: true, hour: 8 } })).body.auto.expiring.days).toBe(3); // untouched fields stay
    expect((await request(app).put('/api/whatsapp/config').set(auth(C.managerToken)).send({ auto: { expiring: { enabled: true } } })).status).toBe(403);
  });

  it('cannot be turned on without the gym\'s consent or a template', async () => {
    await request(app).put('/api/whatsapp/config').set(auth(C.adminToken)).send({ consentConfirmed: false });
    expect((await autoPut({ expiring: { enabled: true } })).status).toBe(400);
    await request(app).put('/api/whatsapp/config').set(auth(C.adminToken)).send({ consentConfirmed: true, templates: { expired: { name: '' } } });
    expect((await autoPut({ expired: { enabled: true } })).status).toBe(400);
    await request(app).put('/api/whatsapp/config').set(auth(C.adminToken)).send({ templates: { expired: { name: 'renewal_soon', lang: 'en', paramCount: 4 } } });
  });

  it('sends at the chosen hour, once a day, and records what happened', async () => {
    await ending('Daily One', 3);
    await autoPut({ expiring: { enabled: true, hour: 9, days: 7 } });
    expect((await runDue(new Date('2026-12-01T01:00:00Z'))).length).toBe(0); // 06:30 India: not yet
    const ran = await runDue(at());
    expect(ran).toEqual([expect.objectContaining({ kind: 'expiring', sent: 1 })]);
    expect(sends()).toHaveLength(1);
    expect((await runDue(at())).length).toBe(0); // the same day: never twice
    const row = await WhatsAppMessage.findOne({ tenantId: C.tenant._id });
    expect(row.auto).toBe(true);
    expect(row.sentBy).toBeNull();
    const cfg = (await request(app).get('/api/whatsapp/config').set(auth(C.adminToken))).body;
    expect(cfg.auto.expiring.lastResult).toMatch(/1 sent/);
    expect((await request(app).get('/api/whatsapp/messages').set(auth(C.adminToken))).body[0].auto).toBe(true);
  });

  it('runs again the next day, picking up whoever is due then', async () => {
    await ending('Day One', 3);
    await autoPut({ expiring: { enabled: true, hour: 9, days: 7 } });
    await runDue(at('2026-12-01'));
    await ending('Day Two', 4);
    const next = await runDue(at('2026-12-02'));
    expect(next[0].sent).toBe(1); // the first person was reminded already and is not sent to again within 3 days
  });

  it('catches up for a few hours after the chosen time (a restart), but not later', async () => {
    await ending('Late', 3);
    await autoPut({ expiring: { enabled: true, hour: 9, days: 7 } });
    expect((await runDue(new Date('2026-12-01T10:00:00Z'))).length).toBe(0); // 15:30 India: too late for today
    expect((await runDue(new Date('2026-12-01T06:00:00Z'))).length).toBe(1); // 11:30 India: within 3 hours
  });

  it('does nothing when the platform switch is off, consent is withdrawn, or the connection is removed', async () => {
    await ending('Safe', 3);
    await autoPut({ expiring: { enabled: true, hour: 9, days: 7 } });
    await flag(C, false);
    expect((await runDue(at())).length).toBe(0);
    await flag(C, true);
    await request(app).put('/api/whatsapp/config').set(auth(C.adminToken)).send({ consentConfirmed: false });
    expect((await runDue(at())).length).toBe(0);
    expect((await request(app).get('/api/whatsapp/config').set(auth(C.adminToken))).body.auto.expiring.enabled).toBe(false); // switched off with it
    expect(sends()).toHaveLength(0);
  });

  it('waits and tries again later when a person is sending at that moment', async () => {
    await ending('Busy', 3);
    await autoPut({ expiring: { enabled: true, hour: 9, days: 7 } });
    await WhatsAppConfig.updateOne({ tenantId: C.tenant._id }, { $set: { sendingUntil: new Date(Date.now() + 60000) } });
    expect((await runDue(at())).length).toBe(0);
    await WhatsAppConfig.updateOne({ tenantId: C.tenant._id }, { $set: { sendingUntil: null } });
    expect((await runDue(at()))[0].sent).toBe(1); // not recorded as run, so the next check still sends it
  });

  it('a campaign can run daily too, honouring consent and its own window', async () => {
    const m = await person(C, { name: 'Birthday Auto', set: { dob: dobToday() } });
    await optIn(m);
    await person(C, { name: 'No Promo Consent', set: { dob: dobToday() } });
    const c = await campaign(C, { auto: { enabled: true, hour: 9 } });
    expect(c.auto).toMatchObject({ enabled: true, hour: 9 });
    const ran = await runDue(at());
    expect(ran.find((r) => r.campaign === 'Birthday').sent).toBe(1);
    expect((await runDue(at())).length).toBe(0);
    expect((await WhatsAppCampaign.findById(c.id)).auto.lastResult).toMatch(/1 sent/);
    const log = (await request(app).get('/api/whatsapp/messages').set(auth(C.adminToken))).body;
    expect(log[0]).toMatchObject({ campaign: 'Birthday', auto: true });
  });

  it('a switched-off campaign, or one whose connection was removed, does not run', async () => {
    const m = await person(C, { name: 'Off Campaign', set: { dob: dobToday() } });
    await optIn(m);
    const c = await campaign(C, { auto: { enabled: true, hour: 9 } });
    await request(app).put(`/api/whatsapp/campaigns/${c.id}`).set(auth(C.adminToken)).send({ isActive: false });
    expect((await runDue(at())).length).toBe(0);
    await request(app).put(`/api/whatsapp/campaigns/${c.id}`).set(auth(C.adminToken)).send({ isActive: true, auto: { enabled: true } });
    await request(app).delete('/api/whatsapp/config').set(auth(C.adminToken));
    expect((await WhatsAppCampaign.findById(c.id)).auto.enabled).toBe(false); // disconnecting stops every daily send
    expect((await runDue(at())).length).toBe(0);
    await connectAndReady(C);
  });

  it('one gym\'s daily send never touches another gym\'s members', async () => {
    await wipe(D);
    await WhatsAppConfig.updateOne({ tenantId: D.tenant._id }, { $set: { 'auto.expiring': { enabled: false, hour: 9, days: 7 } } });
    await ending('Gym C Member', 3);
    await person(D, { name: 'Gym D Member', set: { membershipEnd: new Date(Date.now() + 3 * DAY) } });
    await autoPut({ expiring: { enabled: true, hour: 9, days: 7 } });
    const ran = await runDue(at());
    expect(ran.every((r) => r.tenantId === String(C.tenant._id))).toBe(true);
    expect(await WhatsAppMessage.countDocuments({ tenantId: D.tenant._id })).toBe(0);
  });
});

describe("one gym's campaigns are invisible to every other gym", () => {
  it('cannot be listed, read, changed, previewed, sent, tested or deleted by another gym', async () => {
    await WhatsAppCampaign.deleteMany({ tenantId: C.tenant._id });
    const c = await campaign(C);
    expect((await request(app).get('/api/whatsapp/campaigns').set(auth(D.adminToken))).body).toEqual([]);
    const id = c.id;
    expect((await request(app).put(`/api/whatsapp/campaigns/${id}`).set(auth(D.adminToken)).send({ name: 'Hacked' })).status).toBe(404);
    expect((await request(app).delete(`/api/whatsapp/campaigns/${id}`).set(auth(D.adminToken))).status).toBe(404);
    expect((await preview(D, id)).status).toBe(404);
    expect((await send(D, id)).status).toBe(404);
    expect((await request(app).post(`/api/whatsapp/campaigns/${id}/test`).set(auth(D.adminToken)).send({ to: '9876543210' })).status).toBe(404);
    expect((await request(app).post('/api/whatsapp/campaigns/not-an-id/send').set(auth(D.adminToken)).send({})).status).toBe(404);
    expect((await WhatsAppCampaign.findById(id)).name).toBe('Birthday');
  });
});
