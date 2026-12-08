const crypto = require('crypto');
// Most scenarios below post unsigned callbacks; the one that checks the default turns this off again.
process.env.WHATSAPP_ALLOW_UNSIGNED = 'on';
const {
  app, request, connect, disconnect, seedTenant, createMember, auth,
} = require('./helpers');
const Tenant = require('../models/Tenant');
const Member = require('../models/Member');
const Branch = require('../models/Branch');
const WhatsAppConfig = require('../models/WhatsAppConfig');
const WhatsAppMessage = require('../models/WhatsAppMessage');
const { encrypt, decrypt } = require('../utils/secretBox');

// Bulk WhatsApp through the gym's own WhatsApp Business account. Meta is never called: global fetch is replaced by a fake that
// answers like the Graph API and remembers every call, so the tests can check exactly what would have been sent, and to whom.

const DAY = 86400000;
let A; let B; let calls; let behave;

const fakeGraph = () => jest.fn(async (url, opts = {}) => {
  const u = String(url);
  const body = opts.body ? JSON.parse(opts.body) : null;
  calls.push({ url: u, method: opts.method || 'GET', auth: opts.headers?.Authorization, body });
  const reply = behave ? await behave(u, body, opts) : null;
  if (reply) return { ok: reply.ok !== false, status: reply.status || (reply.ok === false ? 400 : 200), json: async () => reply.json };
  if (/\/message_templates/.test(u)) {
    return { ok: true, status: 200, json: async () => ({ data: [
      { name: 'renewal_soon', language: 'en', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hi {{1}}, {{2}}: plan ends {{3}} ({{4}}).' }] },
      { name: 'plain_hello', language: 'en', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hello' }] },
    ] }) };
  }
  if (/\/messages$/.test(u)) return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${calls.length}` }] }) };
  return { ok: true, status: 200, json: async () => ({ display_phone_number: '+91 98765 43210', verified_name: 'Iron Gym', quality_rating: 'GREEN' }) };
});

const sends = () => calls.filter((c) => /\/messages$/.test(c.url));
const flag = (t, on) => Tenant.updateOne({ _id: t.tenant._id }, { $set: { 'features.features:whatsappBulk': on } });
let seq = 0;
const phone = () => `98765${String(10000 + (seq += 1)).padStart(5, '0')}`;

// A member whose plan ends `days` from now (negative = already ended).
const memberEnding = async (t, days, over = {}) => {
  const m = await createMember(t.managerToken, { branchId: t.branch._id.toString(), planId: t.plan._id.toString(), name: over.name || 'Test Person', phone: over.phone || phone() });
  await Member.updateOne({ _id: m._id }, { $set: { membershipEnd: new Date(Date.now() + days * DAY), membershipStatus: 'active', ...(over.set || {}) } });
  return m;
};
const clearMembers = (t) => Member.deleteMany({ tenantId: t.tenant._id });
const clearMessages = (t) => WhatsAppMessage.deleteMany({ tenantId: t.tenant._id });

const connect_ = (t, body = {}) => request(app).put('/api/whatsapp/config').set(auth(t.adminToken))
  .send({ phoneNumberId: '109876543210', wabaId: '209876543210', accessToken: 'EAAG-secret-token', ...body });
const ready = async (t) => {
  await connect_(t, { templates: { expiring: { name: 'renewal_soon', lang: 'en', paramCount: 4 }, expired: { name: 'renewal_ended', lang: 'en', paramCount: 4 } }, consentConfirmed: true });
};
const preview = (t, body, token = t.adminToken) => request(app).post('/api/whatsapp/preview').set(auth(token)).send(body);
const send = (t, body, token = t.adminToken) => request(app).post('/api/whatsapp/send').set(auth(token)).send(body);

beforeAll(async () => {
  await connect();
  A = await seedTenant('wa-a');
  B = await seedTenant('wa-b');
  await flag(A, true);
  await flag(B, true);
}, 120000);
afterAll(async () => { delete global.fetch; await disconnect(); });
beforeEach(() => { calls = []; behave = null; global.fetch = fakeGraph(); });

describe('the secret box', () => {
  it('still reads a secret saved before SECRETS_KEY was added, and writes new ones with the new key', () => {
    const before = process.env.SECRETS_KEY;
    try {
      delete process.env.SECRETS_KEY;
      const old = encrypt('EAAG-saved-earlier');
      process.env.SECRETS_KEY = 'a-key-added-later-a-key-added-later';
      expect(decrypt(old)).toBe('EAAG-saved-earlier');
      const fresh = encrypt('EAAG-saved-after');
      const jwt = process.env.JWT_SECRET;
      process.env.JWT_SECRET = 'a-different-sign-in-secret-altogether';
      expect(decrypt(fresh)).toBe('EAAG-saved-after'); // no longer tied to the sign-in secret
      expect(decrypt(old)).toBeNull();
      process.env.JWT_SECRET = jwt;
    } finally {
      if (before === undefined) delete process.env.SECRETS_KEY; else process.env.SECRETS_KEY = before;
    }
  });

  it('keeps a secret unreadable without the key, and refuses anything tampered with', () => {
    const stored = encrypt('EAAG-my-token');
    expect(stored).not.toContain('EAAG-my-token');
    expect(decrypt(stored)).toBe('EAAG-my-token');
    expect(encrypt('EAAG-my-token')).not.toBe(stored); // a fresh nonce every time
    const parts = stored.split(':');
    parts[3] = Buffer.from('tampered').toString('base64');
    expect(decrypt(parts.join(':'))).toBeNull();
    expect(decrypt('')).toBeNull();
    expect(decrypt('garbage')).toBeNull();
  });
});

describe('off until the platform switches it on', () => {
  it('every route is closed for a gym without the switch, and the platform default is off', async () => {
    const { FEATURE_REGISTRY } = require('../config/featureRegistry');
    expect(FEATURE_REGISTRY['features:whatsappBulk'].default).toBe(false);
    await Tenant.updateOne({ _id: B.tenant._id }, { $unset: { 'features.features:whatsappBulk': 1 } });
    for (const [m, p] of [['get', '/config'], ['put', '/config'], ['get', '/templates'], ['post', '/test'], ['get', '/status'], ['post', '/preview'], ['post', '/send'], ['get', '/messages']]) {
      const r = await request(app)[m](`/api/whatsapp${p}`).set(auth(B.adminToken)).send({});
      expect([m, p, r.status]).toEqual([m, p, 403]);
      expect(r.body.message).toMatch(/not enabled/i);
    }
    await flag(B, true);
  });
});

describe('who may use it', () => {
  it('needs a sign-in, and only the owner connects the account', async () => {
    expect((await request(app).get('/api/whatsapp/config')).status).toBe(401);
    for (const token of [A.managerToken, A.trainerToken]) {
      expect((await request(app).get('/api/whatsapp/config').set(auth(token))).status).toBe(403);
      expect((await request(app).put('/api/whatsapp/config').set(auth(token)).send({ phoneNumberId: '1234567', accessToken: 'x' })).status).toBe(403);
      expect((await request(app).delete('/api/whatsapp/config').set(auth(token))).status).toBe(403);
    }
    expect((await request(app).post('/api/whatsapp/send').set(auth(A.trainerToken)).send({ kind: 'expiring' })).status).toBe(403);
    expect(calls).toEqual([]);
  });
});

describe('connecting the gym\'s own WhatsApp account', () => {
  it('checks the details with WhatsApp first, then saves them encrypted and never shows the token again', async () => {
    const r = await connect_(A);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ connected: true, phoneNumberId: '109876543210', displayPhone: '+91 98765 43210', verifiedName: 'Iron Gym', ready: false });
    expect(JSON.stringify(r.body)).not.toContain('EAAG-secret-token');
    expect(calls[0].auth).toBe('Bearer EAAG-secret-token');
    expect(calls[0].url).toContain('/109876543210');
    const stored = await WhatsAppConfig.findOne({ tenantId: A.tenant._id }).lean();
    expect(JSON.stringify(stored)).not.toContain('EAAG-secret-token');
    expect(decrypt(stored.tokenEnc)).toBe('EAAG-secret-token');
    const again = await request(app).get('/api/whatsapp/config').set(auth(A.adminToken));
    expect(JSON.stringify(again.body)).not.toContain('EAAG');
    expect(again.body.webhook.url).toContain(`/api/whatsapp/hook/${stored.hookId}`);
    expect(again.body.webhook.verifyToken).toBe(stored.verifyToken);
  });

  it('a branch manager can see whether it is ready, but never the setup address or token', async () => {
    const r = await request(app).get('/api/whatsapp/status').set(auth(A.managerToken));
    expect(r.status).toBe(200);
    expect(r.body.connected).toBe(true);
    expect(r.body.webhook).toBeNull();
    expect(JSON.stringify(r.body)).not.toMatch(/EAAG|verifyToken|hookId/);
  });

  it('refuses a token WhatsApp does not accept, with its own explanation, and saves nothing', async () => {
    await WhatsAppConfig.deleteOne({ tenantId: B.tenant._id });
    behave = () => ({ ok: false, status: 401, json: { error: { message: 'Invalid OAuth access token.', code: 190 } } });
    const r = await connect_(B);
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/access token/i); // in plain words, not Meta's developer text
    expect(await WhatsAppConfig.countDocuments({ tenantId: B.tenant._id })).toBe(0);
  });

  it('rejects typos before calling anyone', async () => {
    for (const bad of [{ phoneNumberId: 'abc' }, { phoneNumberId: '12' }, { wabaId: 'not-a-number' }]) {
      expect((await connect_(A, bad)).status).toBeGreaterThanOrEqual(400);
    }
    expect((await request(app).put('/api/whatsapp/config').set(auth(B.adminToken)).send({})).status).toBe(400); // nothing to connect with
    expect(calls).toEqual([]);
  });

  it('keeps the saved token when only the templates or consent change, and does not call WhatsApp for that', async () => {
    await connect_(A);
    calls = [];
    const r = await request(app).put('/api/whatsapp/config').set(auth(A.adminToken)).send({ templates: { expiring: { name: 'renewal_soon', lang: 'en', paramCount: 4 } }, consentConfirmed: true });
    expect(r.status).toBe(200);
    expect(r.body.templates.expiring.name).toBe('renewal_soon');
    expect(r.body.consentConfirmedAt).toBeTruthy();
    expect(r.body.ready).toBe(true);
    expect(calls).toEqual([]);
    expect(decrypt((await WhatsAppConfig.findOne({ tenantId: A.tenant._id })).tokenEnc)).toBe('EAAG-secret-token');
  });

  it('rejects a template name that is not how WhatsApp writes them', async () => {
    const r = await request(app).put('/api/whatsapp/config').set(auth(A.adminToken)).send({ templates: { expiring: { name: 'Renewal Soon!' } } });
    expect(r.status).toBe(400);
  });

  it("lists the gym's approved templates with how many placeholders each has", async () => {
    const r = await request(app).get('/api/whatsapp/templates').set(auth(A.adminToken));
    expect(r.status).toBe(200);
    expect(r.body.templates).toEqual([
      expect.objectContaining({ name: 'renewal_soon', lang: 'en', paramCount: 4 }),
      expect.objectContaining({ name: 'plain_hello', paramCount: 0 }),
    ]);
    expect(calls[0].url).toContain('/209876543210/message_templates');
  });

  it('disconnecting wipes the credentials', async () => {
    await connect_(B);
    expect((await request(app).delete('/api/whatsapp/config').set(auth(B.adminToken))).body).toEqual({ connected: false });
    expect(await WhatsAppConfig.countDocuments({ tenantId: B.tenant._id })).toBe(0);
    expect((await send(B, { kind: 'expiring' })).status).toBe(409);
  });
});

describe('who a reminder goes to', () => {
  beforeAll(async () => { await ready(A); });
  beforeEach(async () => { await clearMembers(A); await clearMessages(A); });

  it('plans ending within the window (expiring) or ended within the look-back (expired), nobody else', async () => {
    await memberEnding(A, 3, { name: 'Soon One' });
    await memberEnding(A, 6, { name: 'Soon Two' });
    await memberEnding(A, 20, { name: 'Far Away' });
    await memberEnding(A, -4, { name: 'Just Ended' });
    await memberEnding(A, -80, { name: 'Long Gone' });
    const soon = await preview(A, { kind: 'expiring', days: 7 });
    expect(soon.body.people.map((p) => p.name).sort()).toEqual(['Soon One', 'Soon Two']);
    const ended = await preview(A, { kind: 'expired', days: 30 });
    expect(ended.body.people.map((p) => p.name)).toEqual(['Just Ended']);
  });

  it('leaves out opted-out members, members with no usable number, deactivated and frozen ones, and says how many', async () => {
    await memberEnding(A, 2, { name: 'Good' });
    await memberEnding(A, 2, { name: 'Said Stop', set: { whatsappOptOut: true } });
    await memberEnding(A, 2, { name: 'Bad Number', set: { phone: '12345' } });
    await memberEnding(A, 2, { name: 'Left Gym', set: { isActive: false } });
    await memberEnding(A, 2, { name: 'On Hold', set: { membershipStatus: 'frozen' } });
    const r = await preview(A, { kind: 'expiring', days: 7 });
    expect(r.body.people.map((p) => p.name)).toEqual(['Good']);
    expect(r.body.skipped).toMatchObject({ optedOut: 1, noPhone: 1 });
  });

  it('only ever includes this gym\'s members', async () => {
    await memberEnding(A, 2, { name: 'Mine' });
    await memberEnding(B, 2, { name: 'Theirs' });
    const r = await preview(A, { kind: 'expiring', days: 7 });
    expect(r.body.people.map((p) => p.name)).toEqual(['Mine']);
  });

  it('a branch manager sees only their own branch, even if they ask for another', async () => {
    const other = await Branch.create({ tenantId: A.tenant._id, name: 'Other Branch' });
    await memberEnding(A, 2, { name: 'Main Branch Member' });
    const far = await memberEnding(A, 2, { name: 'Other Branch Member' });
    await Member.updateOne({ _id: far._id }, { $set: { branchId: other._id } });
    expect((await preview(A, { kind: 'expiring', days: 7 })).body.people).toHaveLength(2);
    const mgr = await preview(A, { kind: 'expiring', days: 7, branchId: String(other._id) }, A.managerToken);
    expect(mgr.body.people.map((p) => p.name)).toEqual(['Main Branch Member']);
    const owner = await preview(A, { kind: 'expiring', days: 7, branchId: String(other._id) });
    expect(owner.body.people.map((p) => p.name)).toEqual(['Other Branch Member']);
  });

  it('rejects an unknown kind', async () => {
    expect((await preview(A, { kind: 'promo' })).status).toBe(400);
    expect((await send(A, { kind: 'promo' })).status).toBe(400);
  });
});

describe('sending', () => {
  beforeEach(async () => { await ready(A); await clearMembers(A); await clearMessages(A); calls = []; });

  it('sends the gym\'s approved template to each person, with their first name, the gym, the end date and the days left', async () => {
    await memberEnding(A, 3, { name: 'Priya Nair', phone: '9876511111' });
    const r = await send(A, { kind: 'expiring', days: 7 });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ sent: 1, failed: 0 });
    expect(sends()).toHaveLength(1);
    const c = sends()[0];
    expect(c.url).toContain('/109876543210/messages');
    expect(c.auth).toBe('Bearer EAAG-secret-token');
    expect(c.body).toMatchObject({ messaging_product: 'whatsapp', to: '919876511111', type: 'template' });
    expect(c.body.template.name).toBe('renewal_soon');
    expect(c.body.template.language.code).toBe('en');
    const params = c.body.template.components[0].parameters.map((p) => p.text);
    expect(params[0]).toBe('Priya');
    expect(params[1]).toBe('wa-a Gym');
    expect(params[2]).toMatch(/\d{4}$/);
    expect(params[3]).toMatch(/^[23] days left$/);
  });

  it('uses the "ended" template and wording for expired members', async () => {
    await memberEnding(A, -3, { name: 'Late Joiner' });
    await send(A, { kind: 'expired', days: 30 });
    expect(sends()[0].body.template.name).toBe('renewal_ended');
    expect(sends()[0].body.template.components[0].parameters[3].text).toBe('ended');
  });

  it('sends only as many placeholders as the template has', async () => {
    await request(app).put('/api/whatsapp/config').set(auth(A.adminToken)).send({ templates: { expiring: { name: 'short_one', lang: 'en', paramCount: 2 } } });
    await memberEnding(A, 3, { name: 'Two Params' });
    await send(A, { kind: 'expiring', days: 7 });
    expect(sends()[0].body.template.components[0].parameters).toHaveLength(2);
  });

  it('records every message, and does not send the same reminder again within 3 days unless forced', async () => {
    await memberEnding(A, 3, { name: 'Once Only' });
    expect((await send(A, { kind: 'expiring', days: 7 })).body.sent).toBe(1);
    const again = await send(A, { kind: 'expiring', days: 7 });
    expect(again.body).toMatchObject({ sent: 0, skipped: { recentlySent: 1 } });
    expect(sends()).toHaveLength(1);
    expect((await send(A, { kind: 'expiring', days: 7, force: true })).body.sent).toBe(1);
    const log = await request(app).get('/api/whatsapp/messages').set(auth(A.adminToken));
    expect(log.body.map((m) => m.status)).toEqual(['sent', 'sent']);
    expect(log.body[0].member.name).toBe('Once Only');
    const row = await WhatsAppMessage.findOne({ tenantId: A.tenant._id }).lean();
    expect(row.phoneLast4).toHaveLength(4);
    expect(JSON.stringify(row)).not.toMatch(/9876\d{6}/); // the full number is not kept in the log
  });

  it('a failure for one person is recorded and the others still go out', async () => {
    await memberEnding(A, 3, { name: 'Works', phone: '9876522221' });
    await memberEnding(A, 3, { name: 'Breaks', phone: '9876522222' });
    behave = (url, body) => (body?.to === '919876522222' ? { ok: false, status: 400, json: { error: { message: 'Recipient is not a WhatsApp user', code: 131026 } } } : null);
    const r = await send(A, { kind: 'expiring', days: 7 });
    expect(r.body).toMatchObject({ sent: 1, failed: 1 });
    expect(r.body.results[0].error).toMatch(/not on WhatsApp/i);
    const failed = await WhatsAppMessage.findOne({ tenantId: A.tenant._id, status: 'failed' });
    expect(failed.error).toMatch(/not on WhatsApp/i);
    // a failed message does not count as "already reminded": it is tried again next time
    behave = null;
    expect((await send(A, { kind: 'expiring', days: 7 })).body.sent).toBe(1);
  });

  it('stops at once when WhatsApp rejects the access token, and tells the owner', async () => {
    for (let i = 0; i < 8; i += 1) await memberEnding(A, 3, { name: `Person ${i}` });
    behave = () => ({ ok: false, status: 401, json: { error: { message: 'Error validating access token: Session has expired', code: 190 } } });
    const r = await send(A, { kind: 'expiring', days: 7 });
    expect(r.body.sent).toBe(0);
    expect(sends().length).toBeLessThan(8); // it did not keep hammering a dead token
    expect((await request(app).get('/api/whatsapp/config').set(auth(A.adminToken))).body.lastError).toMatch(/access token/i);
  });

  it('will not send until members\' consent is confirmed and a template is chosen', async () => {
    await memberEnding(A, 3, { name: 'Waits' });
    await request(app).put('/api/whatsapp/config').set(auth(A.adminToken)).send({ consentConfirmed: false });
    const noConsent = await send(A, { kind: 'expiring', days: 7 });
    expect(noConsent.status).toBe(409);
    expect(noConsent.body.message).toMatch(/agreed to receive/);
    await request(app).put('/api/whatsapp/config').set(auth(A.adminToken)).send({ consentConfirmed: true, templates: { expiring: { name: '' } } });
    const noTemplate = await send(A, { kind: 'expiring', days: 7 });
    expect(noTemplate.status).toBe(409);
    expect(sends()).toHaveLength(0);
  });

  it('is capped: one send is limited, and the day has a limit', async () => {
    process.env.WHATSAPP_DAILY_CAP = '3';
    try {
      for (let i = 0; i < 5; i += 1) await memberEnding(A, 3, { name: `Cap ${i}` });
      const r = await send(A, { kind: 'expiring', days: 7 });
      expect(r.body.sent).toBe(3);
      expect(r.body.notSentBecauseOfLimit).toBe(2);
      const next = await send(A, { kind: 'expiring', days: 7, force: true });
      expect(next.status).toBe(429);
      expect(next.body.message).toMatch(/daily limit/i);
    } finally { delete process.env.WHATSAPP_DAILY_CAP; }
  });

  it('a branch manager can send for their own branch only', async () => {
    const other = await Branch.create({ tenantId: A.tenant._id, name: 'Elsewhere' });
    await memberEnding(A, 3, { name: 'Same Branch', phone: '9876533331' });
    const far = await memberEnding(A, 3, { name: 'Other Branch', phone: '9876533332' });
    await Member.updateOne({ _id: far._id }, { $set: { branchId: other._id } });
    const r = await send(A, { kind: 'expiring', days: 7, branchId: String(other._id) }, A.managerToken);
    expect(r.body.sent).toBe(1);
    expect(sends()[0].body.to).toBe('919876533331');
  });

  it('can be limited to chosen people', async () => {
    const one = await memberEnding(A, 3, { name: 'Chosen' });
    await memberEnding(A, 3, { name: 'Not Chosen' });
    const r = await send(A, { kind: 'expiring', days: 7, memberIds: [one._id] });
    expect(r.body.sent).toBe(1);
  });

  it('a test message goes to the number typed, uses the template, and is logged as a test', async () => {
    const r = await request(app).post('/api/whatsapp/test').set(auth(A.adminToken)).send({ kind: 'expiring', to: '98765 99999' });
    expect(r.status).toBe(200);
    expect(sends()[0].body.to).toBe('919876599999');
    expect((await WhatsAppMessage.findOne({ tenantId: A.tenant._id, kind: 'test' })).status).toBe('sent');
    expect((await request(app).post('/api/whatsapp/test').set(auth(A.adminToken)).send({ to: '12' })).status).toBe(400);
    // test messages do not eat the day's allowance
    process.env.WHATSAPP_DAILY_CAP = '1';
    try { await memberEnding(A, 3, { name: 'After Test' }); expect((await send(A, { kind: 'expiring', days: 7 })).body.sent).toBe(1); } finally { delete process.env.WHATSAPP_DAILY_CAP; }
  });
});

describe('one gym can never reach another gym\'s WhatsApp', () => {
  it('each gym has its own connection, log and members', async () => {
    await ready(A);
    await WhatsAppConfig.deleteOne({ tenantId: B.tenant._id });
    expect((await request(app).get('/api/whatsapp/config').set(auth(B.adminToken))).body).toEqual({ connected: false });
    expect((await send(B, { kind: 'expiring' })).status).toBe(409); // B never connected, whatever A did
    await memberEnding(A, 3, { name: 'A Person' });
    await send(A, { kind: 'expiring', days: 7, force: true });
    expect((await request(app).get('/api/whatsapp/messages').set(auth(B.adminToken))).body).toEqual([]);
    expect((await request(app).get('/api/whatsapp/messages').set(auth(A.adminToken))).body.length).toBeGreaterThan(0);
  });

  it("connecting gym B does not change gym A's account", async () => {
    await connect_(B, { phoneNumberId: '555000111222', accessToken: 'EAAG-gym-b' });
    const a = await WhatsAppConfig.findOne({ tenantId: A.tenant._id });
    expect(a.phoneNumberId).toBe('109876543210');
    expect(decrypt(a.tokenEnc)).toBe('EAAG-secret-token');
    expect(decrypt((await WhatsAppConfig.findOne({ tenantId: B.tenant._id })).tokenEnc)).toBe('EAAG-gym-b');
  });
});

describe('what WhatsApp tells us back', () => {
  let cfg; let hook;
  beforeAll(async () => { await ready(A); cfg = await WhatsAppConfig.findOne({ tenantId: A.tenant._id }); hook = `/api/whatsapp/hook/${cfg.hookId}`; });

  it('answers Meta\'s setup check only with the right token', async () => {
    const ok = await request(app).get(hook).query({ 'hub.mode': 'subscribe', 'hub.verify_token': cfg.verifyToken, 'hub.challenge': '12345' });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('12345');
    expect((await request(app).get(hook).query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '1' })).status).toBe(403);
    expect((await request(app).get(hook).query({ 'hub.mode': 'subscribe', 'hub.challenge': '1' })).status).toBe(403);
    expect((await request(app).get('/api/whatsapp/hook/nonexistent').query({ 'hub.mode': 'subscribe', 'hub.verify_token': cfg.verifyToken })).status).toBe(404);
  });

  it('updates a message as it is delivered and read, and never moves it backwards', async () => {
    const m = await WhatsAppMessage.create({ tenantId: A.tenant._id, kind: 'expiring', status: 'sent', waMessageId: 'wamid.HOOK1' });
    const status = (s) => request(app).post(hook).send({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.HOOK1', status: s }] } }] }] });
    expect((await status('delivered')).status).toBe(200);
    expect((await WhatsAppMessage.findById(m._id)).status).toBe('delivered');
    await status('read');
    await status('delivered'); // arrives late
    expect((await WhatsAppMessage.findById(m._id)).status).toBe('read');
  });

  it('a member replying STOP is never messaged again, whatever way their number was typed', async () => {
    await clearMembers(A);
    const formatted = await memberEnding(A, 3, { name: 'Formats Number', set: { phone: '+91 98765-44444' } });
    const other = await memberEnding(A, 3, { name: 'Keeps Receiving', phone: '9876555555' });
    const reply = (from, body) => request(app).post(hook).send({ entry: [{ changes: [{ value: { messages: [{ from, type: 'text', text: { body } }] } }] }] });
    await reply('919876544444', 'Thanks!');
    expect((await Member.findById(formatted._id)).whatsappOptOut).toBe(false); // an ordinary reply changes nothing
    expect((await reply('919876544444', ' STOP ')).status).toBe(200);
    expect((await Member.findById(formatted._id)).whatsappOptOut).toBe(true);
    expect((await Member.findById(other._id)).whatsappOptOut).toBe(false);
    const r = await preview(A, { kind: 'expiring', days: 7, force: true });
    expect(r.body.people.map((p) => p.name)).toEqual(['Keeps Receiving']);
  });

  it("a STOP for gym A cannot opt out gym B's member with the same number", async () => {
    const same = '9876577777';
    const mine = await memberEnding(A, 3, { name: 'A Side', phone: same });
    const theirs = await memberEnding(B, 3, { name: 'B Side', phone: same });
    await request(app).post(hook).send({ entry: [{ changes: [{ value: { messages: [{ from: '91' + same, type: 'text', text: { body: 'stop' } }] } }] }] });
    expect((await Member.findById(mine._id)).whatsappOptOut).toBe(true);
    expect((await Member.findById(theirs._id)).whatsappOptOut).toBe(false);
  });

  it('with the app secret saved, believes only bodies Meta signed', async () => {
    await request(app).put('/api/whatsapp/config').set(auth(A.adminToken)).send({ appSecret: 'meta-app-secret' });
    const m = await WhatsAppMessage.create({ tenantId: A.tenant._id, kind: 'expiring', status: 'sent', waMessageId: 'wamid.SIGNED' });
    const body = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.SIGNED', status: 'read' }] } }] }] });
    const sign = (secret) => `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
    const post = (sig) => request(app).post(hook).set('Content-Type', 'application/json').set('X-Hub-Signature-256', sig).send(body);
    expect((await post(sign('someone-elses-secret'))).status).toBe(401);
    expect((await post('sha256=short')).status).toBe(401);
    expect((await request(app).post(hook).set('Content-Type', 'application/json').send(body)).status).toBe(401);
    expect((await WhatsAppMessage.findById(m._id)).status).toBe('sent');
    expect((await post(sign('meta-app-secret'))).status).toBe(200);
    expect((await WhatsAppMessage.findById(m._id)).status).toBe('read');
    await request(app).put('/api/whatsapp/config').set(auth(A.adminToken)).send({ appSecret: null });
  });

  it('refuses callbacks for a gym that has not saved its app secret', async () => {
    const prev = process.env.WHATSAPP_ALLOW_UNSIGNED;
    delete process.env.WHATSAPP_ALLOW_UNSIGNED;
    try {
      const m = await WhatsAppMessage.create({ tenantId: A.tenant._id, kind: 'expiring', status: 'sent', waMessageId: 'wamid.UNSIGNED' });
      const r = await request(app).post(hook).send({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.UNSIGNED', status: 'read' }] } }] }] });
      expect(r.status).toBe(401);
      expect((await WhatsAppMessage.findById(m._id)).status).toBe('sent');
    } finally { process.env.WHATSAPP_ALLOW_UNSIGNED = prev; }
  });

  it('is acknowledged but ignored when the gym\'s switch is off', async () => {
    const m = await WhatsAppMessage.create({ tenantId: A.tenant._id, kind: 'expiring', status: 'sent', waMessageId: 'wamid.OFF' });
    await flag(A, false);
    const r = await request(app).post(hook).send({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.OFF', status: 'read' }] } }] }] });
    expect(r.status).toBe(200);
    expect((await WhatsAppMessage.findById(m._id)).status).toBe('sent');
    await flag(A, true);
  });
});

describe('members can be taken off the list by staff too', () => {
  it('the owner can mark a member "do not message on WhatsApp", and undo it', async () => {
    const m = await memberEnding(A, 3, { name: 'Staff Marked' });
    const put = (v) => request(app).put(`/api/members/${m._id}`).set(auth(A.managerToken)).send({ whatsappOptOut: v });
    expect((await put(true)).status).toBe(200);
    expect((await Member.findById(m._id)).whatsappOptOut).toBe(true);
    expect((await put(false)).status).toBe(200);
    expect((await Member.findById(m._id)).whatsappOptOut).toBe(false);
    expect((await put('yes')).status).toBe(400);
  });
});

// ---- appended to whatsappBulk.test.js: scenarios a real gym will hit ----

describe('real-world failures a gym will hit', () => {
  beforeEach(async () => { await ready(A); await clearMembers(A); await clearMessages(A); calls = []; await WhatsAppConfig.updateOne({ tenantId: A.tenant._id }, { $set: { sendingUntil: null, lastError: '' } }); });

  it('a template that does not match (wrong number of placeholders) stops the send after a few failures instead of failing all of them', async () => {
    for (let i = 0; i < 12; i += 1) await memberEnding(A, 3, { name: `Person ${i}` });
    behave = (url, body) => (body ? { ok: false, status: 400, json: { error: { message: 'Number of parameters does not match the expected number of params', code: 132000 } } } : null);
    const r = await send(A, { kind: 'expiring', days: 7 });
    expect(r.body.sent).toBe(0);
    expect(r.body.stoppedReason).toMatch(/template/i);
    expect(sends().length).toBeLessThan(12); // gave up early: members were not charged-for-nothing or spammed with failed calls
    expect(r.body.notAttempted).toBeGreaterThan(0);
  });

  it('turns WhatsApp\'s error codes into something an owner can act on', async () => {
    await memberEnding(A, 3, { name: 'One' });
    behave = (url, body) => (body ? { ok: false, status: 400, json: { error: { message: '(#132001) Template name does not exist in the translation', code: 132001 } } } : null);
    const r = await send(A, { kind: 'expiring', days: 7 });
    expect(r.body.results[0].error).toMatch(/template.*(not found|approved)|language/i);
    behave = (url, body) => (body ? { ok: false, status: 400, json: { error: { message: 'Message undeliverable', code: 131026 } } } : null);
    const r2 = await send(A, { kind: 'expiring', days: 7 });
    expect(r2.body.results[0].error).toMatch(/not on WhatsApp|cannot receive/i);
  });

  it('stops when WhatsApp says the gym is sending too fast or has hit its limit, and explains', async () => {
    for (let i = 0; i < 10; i += 1) await memberEnding(A, 3, { name: `Rate ${i}` });
    behave = (url, body) => (body ? { ok: false, status: 429, json: { error: { message: 'Too many messages', code: 130429 } } } : null);
    const r = await send(A, { kind: 'expiring', days: 7 });
    expect(r.body.stoppedReason).toMatch(/too fast|limit|wait/i);
    expect(sends().length).toBeLessThan(10);
  });

  it('two sends at once cannot message the same people twice (a double click)', async () => {
    for (let i = 0; i < 6; i += 1) await memberEnding(A, 3, { name: `Twice ${i}` });
    behave = async () => { await new Promise((r) => setTimeout(r, 40)); return null; };
    const [one, two] = await Promise.all([send(A, { kind: 'expiring', days: 7 }), send(A, { kind: 'expiring', days: 7 })]);
    const codes = [one.status, two.status].sort();
    expect(codes).toEqual([200, 409]);
    const loser = one.status === 409 ? one : two;
    expect(loser.body.message).toMatch(/already (running|being sent)/i);
    expect(sends()).toHaveLength(6);
    // and the lock is released afterwards
    expect((await send(A, { kind: 'expiring', days: 7, force: true })).status).toBe(200);
  });

  it('a lock left behind by a crashed send does not block the gym for long', async () => {
    await WhatsAppConfig.updateOne({ tenantId: A.tenant._id }, { $set: { sendingUntil: new Date(Date.now() - 1000) } });
    await memberEnding(A, 3, { name: 'After Crash' });
    expect((await send(A, { kind: 'expiring', days: 7 })).status).toBe(200);
  });

  it('only sends to numbers that can be a mobile: a 10-digit number must start with 6 to 9', async () => {
    await memberEnding(A, 3, { name: 'Landline Style', phone: '2212345678' });
    await memberEnding(A, 3, { name: 'Real Mobile', phone: '9876544441' });
    const r = await preview(A, { kind: 'expiring', days: 7 });
    expect(r.body.people.map((p) => p.name)).toEqual(['Real Mobile']);
    expect(r.body.skipped.noPhone).toBe(1);
  });

  it('cleans names so WhatsApp does not reject the message (line breaks, tabs, runs of spaces, very long names, empty)', async () => {
    await memberEnding(A, 3, { name: 'Asha\nKumari   Devi', phone: '9876544442' });
    await send(A, { kind: 'expiring', days: 7 });
    const p = sends()[0].body.template.components[0].parameters.map((x) => x.text);
    expect(p[0]).toBe('Asha');
    p.forEach((t) => { expect(t).not.toMatch(/[\n\t]| {2,}/); expect(t.length).toBeGreaterThan(0); expect(t.length).toBeLessThanOrEqual(60); });
    const { __test } = require('../controllers/whatsappController');
    expect(__test.cleanParam('  A \n\t B   C ')).toBe('A B C');
    expect(__test.cleanParam('')).toBe('-');
    expect(__test.cleanParam('x'.repeat(200))).toHaveLength(60);
  });

  it('"Check connection" re-verifies the saved token with WhatsApp and records the result', async () => {
    const ok = await request(app).post('/api/whatsapp/config/check').set(auth(A.adminToken)).send({});
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ connected: true, displayPhone: '+91 98765 43210' });
    expect(ok.body.lastCheckedAt).toBeTruthy();
    behave = () => ({ ok: false, status: 401, json: { error: { message: 'Error validating access token: Session has expired', code: 190 } } });
    const bad = await request(app).post('/api/whatsapp/config/check').set(auth(A.adminToken)).send({});
    expect(bad.status).toBe(400);
    expect(bad.body.message).toMatch(/expired|access token/i);
    behave = null;
    expect((await request(app).get('/api/whatsapp/config').set(auth(A.adminToken))).body.lastError).toMatch(/expired|access token/i);
    expect((await request(app).post('/api/whatsapp/config/check').set(auth(A.managerToken)).send({})).status).toBe(403);
  });

  it('a gym whose saved token can no longer be read (the server key changed) is told to reconnect, nothing is sent', async () => {
    const keep = (await WhatsAppConfig.findOne({ tenantId: A.tenant._id })).tokenEnc;
    await WhatsAppConfig.updateOne({ tenantId: A.tenant._id }, { $set: { tokenEnc: 'v1:AAAA:AAAA:AAAA' } });
    await memberEnding(A, 3, { name: 'Key Changed' });
    const r = await send(A, { kind: 'expiring', days: 7 });
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/reconnect/i);
    expect(sends()).toHaveLength(0);
    await WhatsAppConfig.updateOne({ tenantId: A.tenant._id }, { $set: { tokenEnc: keep } });
  });

  it('members whose plan was renewed after the preview are not messaged (the send looks again, it does not trust the preview)', async () => {
    const m = await memberEnding(A, 3, { name: 'Renewed Meanwhile' });
    const pre = await preview(A, { kind: 'expiring', days: 7 });
    expect(pre.body.willSend).toBe(1);
    await Member.updateOne({ _id: m._id }, { $set: { membershipEnd: new Date(Date.now() + 40 * DAY) } });
    const r = await send(A, { kind: 'expiring', days: 7 });
    expect(r.body.sent).toBe(0);
  });

  it('a frozen member who becomes active again is included only when their dates say so', async () => {
    await memberEnding(A, 3, { name: 'Frozen', set: { membershipStatus: 'frozen' } });
    expect((await preview(A, { kind: 'expiring', days: 7 })).body.total).toBe(0);
  });
});
